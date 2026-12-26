using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Sankrav.Society.Api.Communities;
using Sankrav.Society.Application.Features.Communities;

namespace Sankrav.Society.Integration.Tests;

public sealed partial class CommunityTests
{
    private static OwnerRow First => new(" A-01 ", " Rao ", "98765-43210", " ");

    [Fact]
    public async Task RegistrationPersistsNormalizedOwnershipAndReplaysOnlyMatchingRows()
    {
        using var http = await CreateSut(Guid.NewGuid());
        var second = new OwnerRow("002", "Dev", "9876543210", " d@example.org ");
        var form = Form with { Owners = [First, second, First with { UnitNumber = "003" }] };
        var id = (await CreateAsync(http, form)).Id;
        Assert.Equal(id, (await CreateAsync(http, form with { Owners = [First.Normalize(), second, form.Owners[2]] })).Id);
        Assert.Equal(HttpStatusCode.Conflict, (await http.PostAsJsonAsync(Route, form with { Owners = [First] })).StatusCode);
        await using var db = fixture.Database.Database();
        var rows = await db.Database.SqlQuery<string>($"""
            SELECT concat_ws('|',u.number,o.name,o.mobile,o.email) AS "Value" FROM society.units u
            JOIN society.ownerships x USING (community,unit_key)
            JOIN society.owners o ON o.community=x.community AND o.id=x.owner
            WHERE u.community={id} ORDER BY u.number
            """).ToArrayAsync();
        Assert.Equal(["002|Dev|+919876543210|d@example.org", "003|Rao|+919876543210", "A-01|Rao|+919876543210"], rows);
        Assert.Equal(2, await db.Database.SqlQuery<int>($"SELECT 1 AS \"Value\" FROM society.owners WHERE community={id}").CountAsync());
        var detailJson = await http.GetFromJsonAsync<JsonElement>($"{Route}/{id}");
        Assert.Equal(["canRename", "id", "name", "roles", "version"],
            detailJson.EnumerateObject().Select(p => p.Name).Order(StringComparer.Ordinal));
        var listEntry = Assert.Single((await http.GetFromJsonAsync<JsonElement[]>(Route))!);
        Assert.Equal(["id", "name", "roles"],
            listEntry.EnumerateObject().Select(p => p.Name).Order(StringComparer.Ordinal));
        var detailText = detailJson.GetRawText();
        Assert.DoesNotContain("d@example.org", detailText, StringComparison.Ordinal);
        Assert.DoesNotContain("+919876543210", detailText, StringComparison.Ordinal);
        Assert.DoesNotContain("Rao", detailText, StringComparison.Ordinal);
    }

    [Fact]
    public async Task BadRowsReturnIndexedFieldsWithoutSavingOrEchoingContacts()
    {
        using var http = await CreateSut(Guid.NewGuid());
        var invalid = First with { UnitNumber = "a-01", Email = "secret", Mobile = "123" };
        var response = await http.PostAsJsonAsync(Route, Form with { Owners = [First, invalid] });
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var body = await response.Content.ReadAsStringAsync();
        Assert.DoesNotContain("secret", body, StringComparison.Ordinal);
        var error = JsonSerializer.Deserialize<JsonElement>(body);
        Assert.Equal("Community.InvalidOwners", error.GetProperty("code").GetString());
        Assert.Equal(["owners[1].unitNumber", "owners[1].mobile", "owners[1].email"], error.GetProperty("fields").Deserialize<string[]>()!);
        Assert.Empty((await http.GetFromJsonAsync<JsonElement[]>(Route))!);
    }

    [Fact]
    public async Task LaterBatchesRespectMembershipAndSerializeDuplicateUnits()
    {
        using var admin = await CreateSut(Guid.NewGuid());
        var actor = Guid.NewGuid();
        using var other = await CreateSut(actor);
        var id = (await CreateAsync(admin, Form)).Id;
        var path = $"{Route}/{id}/owners";
        var batch = new AddOwnersRequest(Guid.NewGuid(), [First]);
        Assert.Equal(HttpStatusCode.NotFound, (await other.PostAsJsonAsync(path, batch)).StatusCode);
        await using var db = fixture.Database.Database();
        await db.Database.ExecuteSqlAsync($"INSERT INTO society.memberships VALUES ({id},{actor})");
        Assert.Equal(HttpStatusCode.Forbidden, (await other.PostAsJsonAsync(path, batch)).StatusCode);
        var pair = await Task.WhenAll(admin.PostAsJsonAsync(path, batch), admin.PostAsJsonAsync(path, batch));
        Assert.All(pair, response => Assert.Equal(HttpStatusCode.OK, response.StatusCode));
        var next = new AddOwnersRequest(Guid.NewGuid(), [First with { UnitNumber = "B" }, First]);
        var conflict = await admin.PostAsJsonAsync(path, next);
        Assert.Equal(HttpStatusCode.Conflict, conflict.StatusCode);
        Assert.Contains("owners[1].unitNumber", await conflict.Content.ReadAsStringAsync(), StringComparison.Ordinal);
        var fresh = next with { Owners = [next.Owners[0]] };
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsJsonAsync(path, fresh with { RequestId = batch.RequestId })).StatusCode);
        var race = await Task.WhenAll(
            admin.PostAsJsonAsync(path, fresh), admin.PostAsJsonAsync(path, fresh with { RequestId = Guid.NewGuid() }));
        Assert.Equal([HttpStatusCode.OK, HttpStatusCode.Conflict], race.Select(x => x.StatusCode).Order());
        await CreateAsync(other, Form with { Owners = [First] });
    }

    [Fact]
    public async Task RegisterSupportsLargeUnicodeBatchesAndRejectsOversizedOrEmptyAppend()
    {
        using var admin = await CreateSut(Guid.NewGuid());
        var rows = Enumerable.Range(0, 100).Select(i => First with
        {
            UnitNumber = $"A-{i}",
            OwnerName = new string('क', 120)
        }).ToArray();
        var id = (await CreateAsync(admin, Form with { Owners = rows })).Id;
        var path = $"{Route}/{id}/owners";
        var empty = new AddOwnersRequest(Guid.NewGuid(), []);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsJsonAsync(path, empty)).StatusCode);
        var oversized = Form with { Owners = [.. rows, First] };
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsJsonAsync(Route, oversized)).StatusCode);
        await using var db = fixture.Database.Database();
        var count = await db.Database.SqlQuery<int>($"SELECT 1 AS \"Value\" FROM society.ownerships WHERE community={id}").CountAsync();
        Assert.Equal(100, count);
    }

    [Fact]
    public async Task FailureInLastWriteRollsBackCommunityAndReceipt()
    {
        using var admin = await CreateSut(Guid.NewGuid());
        var form = Form with { Owners = [First, First with { UnitNumber = "FAIL" }] };
        await using var db = fixture.Database.Database();
        await db.Database.ExecuteSqlRawAsync("ALTER TABLE society.ownerships ADD CONSTRAINT simulate_failure CHECK(unit_key <> 'FAIL')");
        try
        {
            Assert.Equal(HttpStatusCode.ServiceUnavailable, (await admin.PostAsJsonAsync(Route, form)).StatusCode);
            Assert.Empty((await admin.GetFromJsonAsync<JsonElement[]>(Route))!);
            var receipts = db.Database.SqlQuery<int>($"SELECT 1 AS \"Value\" FROM society.receipts WHERE request={form.RequestId}");
            Assert.False(await receipts.AnyAsync());
        }
        finally
        {
            await db.Database.ExecuteSqlRawAsync("ALTER TABLE society.ownerships DROP CONSTRAINT simulate_failure");
        }

        await CreateAsync(admin, form);
    }

    [Fact]
    public async Task RuntimeReadsRequireBothLocalAdminAndTransactionTarget()
    {
        var actor = Guid.NewGuid();
        using var admin = await CreateSut(actor);
        using var other = await CreateSut(Guid.NewGuid());
        var own = (await CreateAsync(admin, Form with { Owners = [First] })).Id;
        var foreign = (await CreateAsync(other, Form with { Owners = [First] })).Id;
        await using var connection = new Npgsql.NpgsqlConnection(fixture.Database.Runtime);
        await connection.OpenAsync();
        await using var count = new Npgsql.NpgsqlCommand("SELECT count(*) FROM society.owners", connection);
        foreach (var target in new[] { own, foreign })
        {
            await using var transaction = await connection.BeginTransactionAsync();
            await using var scope = new Npgsql.NpgsqlCommand(
                "SELECT set_config('society.actor',$1,true),set_config('society.target',$2,true)", connection);
            scope.Parameters.AddWithValue(actor.ToString());
            scope.Parameters.AddWithValue(target.ToString());
            await scope.ExecuteNonQueryAsync();
            Assert.Equal(target == own ? 1L : 0L, await count.ExecuteScalarAsync());
            await transaction.CommitAsync();
            Assert.Equal(0L, await count.ExecuteScalarAsync());
        }
    }

    [Fact]
    public async Task MissingOwnerFieldsAreReportedByIndexOnBothRoutes()
    {
        using var admin = await CreateSut(Guid.NewGuid());
        var rows = new[] { First with { OwnerName = null!, Mobile = null! } };
        var id = (await CreateAsync(admin, Form)).Id;
        var create = await admin.PostAsJsonAsync(Route, Form with { Owners = rows });
        var append = await admin.PostAsJsonAsync($"{Route}/{id}/owners", new AddOwnersRequest(Guid.NewGuid(), rows));
        foreach (var response in new[] { create, append })
        {
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
            var body = await response.Content.ReadAsStringAsync();
            Assert.Contains("owners[0].ownerName", body, StringComparison.Ordinal);
            Assert.Contains("owners[0].mobile", body, StringComparison.Ordinal);
        }
    }

    [Fact]
    public async Task OnlyBatchRoutesAllowLargerRequestsAndBothEnforceTheCap()
    {
        using var admin = await CreateSut(Guid.NewGuid());
        var id = (await CreateAsync(admin, Form)).Id;
        var oversized = new string('A', 384 * 1024);
        var create = await admin.PostAsJsonAsync(Route, Form with { Address = oversized });
        var batch = new AddOwnersRequest(Guid.NewGuid(), [First with { OwnerName = oversized }]);
        var append = await admin.PostAsJsonAsync($"{Route}/{id}/owners", batch);
        var rename = await admin.PatchAsJsonAsync($"{Route}/{id}", new RenameRequest(new string('A', 16384), 1));
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, create.StatusCode);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, append.StatusCode);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, rename.StatusCode);
    }
}
