using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using NSubstitute;
using Sankrav.Identity.Client;
using Sankrav.Identity.Contracts;
using Sankrav.Society.Api.Communities;
using Sankrav.Society.Domain;

namespace Sankrav.Society.Integration.Tests;

public sealed partial class CommunityTests(LoginFixture fixture) : IClassFixture<LoginFixture>
{
    private const string Route = "/api/communities";
    private static RegisterRequest Form => new(Guid.NewGuid(), " Avenue ", " Street\r\nCity ", "IN-TG", "500001",
        "98765-43210", " office@example.org ");

    private async Task<HttpClient> CreateSut(Guid actor)
    {
        var http = fixture.CreateClient(new() { BaseAddress = new Uri(LoginFixture.Origin) });
        var secret = Convert.ToHexString(RandomNumberGenerator.GetBytes(22))[..43];
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(secret)));
        await using var db = fixture.Database.Database();
        await db.Database.ExecuteSqlAsync($"""
            INSERT INTO society_login.links(id, issuer, subject) VALUES ({actor},{LoginFixture.Issuer},{actor.ToString()})
                ON CONFLICT DO NOTHING;
            INSERT INTO society_login.sessions(hash,link,sid,revision,auth_time,evaluated,expires)
                VALUES ({hash},{actor},'sample',1,1,now(),now()+interval '1 hour')
            """);
        var now = DateTimeOffset.UtcNow;
        fixture.Client.CheckAsync(Arg.Any<StatusRequest>(), Arg.Any<CancellationToken>())
            .Returns(new StatusCheck([new(true, 1, now.AddHours(1).ToUnixTimeSeconds())], now));
        http.DefaultRequestHeaders.Add("Cookie", "__Host-Society=" + secret);
        var session = await http.GetFromJsonAsync<JsonElement>("/api/auth/session");
        http.DefaultRequestHeaders.Add("X-Session-Tag", session.GetProperty("sessionTag").GetString());
        var token = await http.GetFromJsonAsync<JsonElement>("/api/auth/csrf");
        http.DefaultRequestHeaders.Add("X-CSRF", token.GetProperty("token").GetString());
        return http;
    }

    private static async Task<Community> CreateAsync(HttpClient http, RegisterRequest form)
    {
        using var response = await http.PostAsJsonAsync(Route, form);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var community = await response.Content.ReadFromJsonAsync<Community>();
        Assert.NotNull(community);
        Assert.True(community.CanRename);
        Assert.Equal(form.Name.Trim(), community.Name);
        return community;
    }

    [Fact]
    public async Task RegistrationRetriesAcrossSessionsAreAtomicAndPrivate()
    {
        var actor = Guid.NewGuid();
        using var first = await CreateSut(actor);
        using var second = await CreateSut(actor);
        Assert.Empty((await first.GetFromJsonAsync<JsonElement[]>(Route))!);
        var form = Form;
        var pair = await Task.WhenAll(CreateAsync(first, form), CreateAsync(second, form with { ContactPhone = " +91 98765-43210 " }));
        var id = pair[0].Id;
        Assert.Equal(id, pair[1].Id);
        var conflict = await first.PostAsJsonAsync(Route, form with { Address = "Different" });
        Assert.Equal(HttpStatusCode.Conflict, conflict.StatusCode);
        await using var db = fixture.Database.Database();
        var contact = await db.Database.SqlQuery<string>($"""
            SELECT concat_ws('|',address,state_code,pin_code,phone,email) AS "Value" FROM society.contacts WHERE community={id}
            """).SingleAsync();
        Assert.Equal("Street\nCity|IN-TG|500001|+919876543210|office@example.org", contact);
        var item = Assert.Single((await first.GetFromJsonAsync<JsonElement[]>(Route))!);
        Assert.Equal(3, item.EnumerateObject().Count());
        Assert.Equal("Administrator", item.GetProperty("roles")[0].GetString());
        var other = await CreateAsync(first, Form);
        Assert.NotEqual(id, other.Id);
        Assert.Equal(2, (await second.GetFromJsonAsync<JsonElement[]>(Route))!.Length);
        var path = $"{Route}/{id}";
        var updates = await Task.WhenAll(first.PatchAsJsonAsync(path, new RenameRequest("New", 1)),
            second.PatchAsJsonAsync(path, new RenameRequest("New", 1)));
        Assert.Single(updates, r => r.StatusCode == HttpStatusCode.Conflict);
        Assert.Single(updates, r => r.StatusCode == HttpStatusCode.OK);
        var replay = await second.PostAsJsonAsync(Route, form);
        var detail = await replay.Content.ReadFromJsonAsync<Community>();
        Assert.Equal("New", detail!.Name);
        Assert.Equal(2, detail.Version);
        Assert.Equal("Avenue", (await first.GetFromJsonAsync<Community>($"{Route}/{other.Id}"))!.Name);
    }

    [Fact]
    public async Task AdministratorOfAnotherCommunityNeedsMembershipAndLocalRole()
    {
        using var admin = await CreateSut(Guid.NewGuid());
        var actor = Guid.NewGuid();
        using var other = await CreateSut(actor);
        var form = Form;
        var community = await CreateAsync(admin, form);
        var path = $"{Route}/{community.Id}";
        var rename = new RenameRequest("Changed", 1);
        Assert.NotEqual(community.Id, (await CreateAsync(other, form)).Id);
        Assert.Equal(HttpStatusCode.NotFound, (await other.GetAsync(path)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await other.PatchAsJsonAsync(path, rename)).StatusCode);
        await using var db = fixture.Database.Database();
        await db.Database.ExecuteSqlAsync($"""
            INSERT INTO society.memberships VALUES ({community.Id},{actor})
            """);
        Assert.Empty((await other.GetFromJsonAsync<Community>(path))!.Roles);
        await db.Database.ExecuteSqlAsync($"""
            INSERT INTO society.roles VALUES ({community.Id},{actor},'Owner'), ({community.Id},{actor},'Renter')
            """);
        var member = await other.GetFromJsonAsync<Community>(path);
        Assert.False(member!.CanRename);
        Assert.Equal(["Owner", "Renter"], member.Roles);
        Assert.Equal(HttpStatusCode.Forbidden, (await other.PatchAsJsonAsync(path, rename)).StatusCode);
        await db.Database.ExecuteSqlAsync($"""
            DELETE FROM society.roles WHERE community={community.Id} AND actor<>{actor};
            DELETE FROM society.memberships WHERE community={community.Id} AND actor<>{actor}
            """);
        Assert.Equal(HttpStatusCode.NotFound, (await admin.PostAsJsonAsync(Route, form)).StatusCode);
    }

    [Fact]
    public async Task InvalidInputAndMissingProofFailClosed()
    {
        using var anonymous = fixture.CreateClient(new() { BaseAddress = new Uri(LoginFixture.Origin) });
        Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.GetAsync(Route)).StatusCode);
        using var http = await CreateSut(Guid.NewGuid());
        using var invalidJson = new StringContent("{", Encoding.UTF8, "application/json");
        Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.PostAsync(Route, invalidJson)).StatusCode);
        var malformed = await http.PostAsJsonAsync(Route, new { requestId = "private-value" });
        Assert.Equal(HttpStatusCode.BadRequest, malformed.StatusCode);
        Assert.DoesNotContain("private-value", await malformed.Content.ReadAsStringAsync(), StringComparison.Ordinal);
        var bad = await http.PostAsJsonAsync(Route, Form with { Name = " ", RequestId = Guid.Empty });
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        var patch = await http.PatchAsJsonAsync($"{Route}/{Guid.NewGuid()}", new RenameRequest(" ", 0));
        Assert.Equal(HttpStatusCode.BadRequest, patch.StatusCode);
        http.DefaultRequestHeaders.Remove("X-CSRF");
        var denied = await http.PatchAsJsonAsync($"{Route}/{Guid.NewGuid()}", new { });
        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        Assert.Equal("Community.Csrf", (await denied.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString());
        Assert.Equal(HttpStatusCode.Forbidden, (await http.PostAsJsonAsync(Route, Form)).StatusCode);
        fixture.Client.CheckAsync(Arg.Any<StatusRequest>(), Arg.Any<CancellationToken>())
            .Returns(new StatusCheck([new(false, 1, null)], DateTimeOffset.UtcNow));
        Assert.Equal(HttpStatusCode.Unauthorized, (await http.GetAsync(Route)).StatusCode);
        fixture.Client.CheckAsync(Arg.Any<StatusRequest>(), Arg.Any<CancellationToken>())
            .Returns(new StatusCheck([], DateTimeOffset.UtcNow.AddHours(-1)));
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await http.GetAsync(Route)).StatusCode);
    }
}
