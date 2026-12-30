using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Sankrav.Society.Api.Communities;
using Sankrav.Society.Application.Features.Communities;

namespace Sankrav.Society.Integration.Tests;

public sealed partial class CommunityTests
{
    [Fact]
    public async Task RegisterPaginatesSearchesAndPreservesDisplayNumbersAcrossBatches()
    {
        using var admin = await CreateSut(Guid.NewGuid());
        var empty = (await CreateAsync(admin, Form)).Id;
        var initial = First with { UnitNumber = " B-02 " };
        var id = (await CreateAsync(admin, Form with { Owners = [initial] })).Id;
        var path = $"{Route}/{id}/owners";
        var firstPage = await admin.GetFromJsonAsync<CommunityOwnersPage>(path);
        Assert.NotNull(firstPage);
        Assert.Equal(1, firstPage.TotalCount);
        Assert.Equal(1, firstPage.FilteredCount);
        Assert.Null(firstPage.NextCursor);
        Assert.Equal(new CommunityOwnerRecord("B-02", "Rao", "+919876543210", null, null), Assert.Single(firstPage.Items));

        var extra = new OwnerRow(" a-01 ", " Dev ", "9876543211", " dev@example.org ");
        var batch = new AddOwnersRequest(Guid.NewGuid(), [extra, First with { UnitNumber = "001" }, First with { UnitNumber = "A01" }]);
        using var saved = await admin.PostAsJsonAsync(path, batch);
        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        admin.DefaultRequestHeaders.Remove("X-CSRF");
        using var response = await admin.GetAsync($"{path}?limit=2");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(response.Headers.CacheControl?.NoStore);
        var page1 = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(4, page1.GetProperty("totalCount").GetInt32());
        Assert.Equal(4, page1.GetProperty("filteredCount").GetInt32());
        var cursor = page1.GetProperty("nextCursor").GetString();
        Assert.Equal("A-01", cursor);
        var items1 = page1.GetProperty("items").EnumerateArray().ToArray();
        // COLLATE "C" orders "A-01" (ASCII '-' = 45) before "A01" (ASCII '0' = 48) consistently across locales.
        Assert.Equal(["001", "a-01"], items1.Select(row => row.GetProperty("unitNumber").GetString()));
        Assert.Equal(JsonValueKind.Null, items1[0].GetProperty("email").ValueKind);
        Assert.Equal("dev@example.org", items1[1].GetProperty("email").GetString());

        var page2 = await admin.GetFromJsonAsync<CommunityOwnersPage>($"{path}?limit=2&after={Uri.EscapeDataString(cursor!)}");
        Assert.NotNull(page2);
        Assert.Equal(4, page2.TotalCount);
        Assert.Null(page2.NextCursor);
        Assert.Equal(["A01", "B-02"], page2.Items.Select(row => row.UnitNumber));

        foreach (var search in new[] { "", "&q=a" })
        {
            var counts = await admin.GetFromJsonAsync<CommunityOwnersPage>($"{path}?limit=0{search}");
            Assert.Equal(4, counts!.TotalCount);
            Assert.Empty(counts.Items);
            Assert.Null(counts.NextCursor);
        }

        var phoneMatch = await admin.GetFromJsonAsync<CommunityOwnersPage>($"{path}?q={Uri.EscapeDataString("98765 43211")}");
        Assert.NotNull(phoneMatch);
        Assert.Equal(4, phoneMatch.TotalCount);
        Assert.Equal(1, phoneMatch.FilteredCount);
        Assert.Equal("Dev", Assert.Single(phoneMatch.Items).OwnerName);

        var escapedWildcard = await admin.GetFromJsonAsync<CommunityOwnersPage>($"{path}?q={Uri.EscapeDataString("%")}");
        Assert.NotNull(escapedWildcard);
        Assert.Equal(4, escapedWildcard.TotalCount);
        Assert.Equal(0, escapedWildcard.FilteredCount);
        Assert.Empty(escapedWildcard.Items);

        // Exhausted cursor past the last match preserves exact totalCount and filteredCount in one snapshot.
        var exhaustedFiltered = await admin.GetFromJsonAsync<CommunityOwnersPage>($"{path}?q=Dev&after=Z");
        Assert.NotNull(exhaustedFiltered);
        Assert.Equal(4, exhaustedFiltered.TotalCount);
        Assert.Equal(1, exhaustedFiltered.FilteredCount);
        Assert.Empty(exhaustedFiltered.Items);
        Assert.Null(exhaustedFiltered.NextCursor);

        Assert.Equal(HttpStatusCode.BadRequest, (await admin.GetAsync($"{path}?q={new string('a', 121)}")).StatusCode);

        var emptyPage = await admin.GetFromJsonAsync<CommunityOwnersPage>($"{Route}/{empty}/owners");
        Assert.NotNull(emptyPage);
        Assert.Equal(0, emptyPage.TotalCount);
        Assert.Empty(emptyPage.Items);
    }

    [Fact]
    public async Task RegisterAndWritesEnforceSessionTagAndLocalAdministratorRole()
    {
        var actor = Guid.NewGuid();
        using var other = await CreateSut(actor);
        using var admin = await CreateSut(Guid.NewGuid());
        await CreateAsync(other, Form);
        var id = (await CreateAsync(admin, Form with { Owners = [First] })).Id;
        var path = $"{Route}/{id}/owners";
        Assert.Equal(HttpStatusCode.NotFound, (await other.GetAsync(path)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await admin.GetAsync($"{Route}/{Guid.NewGuid()}/owners")).StatusCode);
        await using var db = fixture.Database.Database();
        await db.Database.ExecuteSqlAsync($"INSERT INTO society.memberships VALUES ({id},{actor})");
        using var denied = await other.GetAsync(path);
        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        var error = await denied.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("Community.Denied", error.GetProperty("code").GetString());

        // A stale tab whose cookie was replaced by another session cannot read or submit with an old X-Session-Tag.
        admin.DefaultRequestHeaders.Remove("X-Session-Tag");
        admin.DefaultRequestHeaders.Add("X-Session-Tag", new string('0', 32));
        Assert.Equal(HttpStatusCode.Unauthorized, (await admin.GetAsync(Route)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await admin.GetAsync($"{Route}/{id}")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await admin.GetAsync(path)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await admin.PostAsJsonAsync(Route, Form)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized,
            (await admin.PostAsJsonAsync(path, new AddOwnersRequest(Guid.NewGuid(), [First with { UnitNumber = "Z-9" }]))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized,
            (await admin.PatchAsJsonAsync($"{Route}/{id}", new RenameRequest("Hijacked", 1))).StatusCode);

        await db.Database.ExecuteSqlAsync($"UPDATE society_login.sessions SET expires=now() WHERE link={actor}");
        Assert.Equal(HttpStatusCode.Unauthorized, (await other.GetAsync(path)).StatusCode);
    }
}
