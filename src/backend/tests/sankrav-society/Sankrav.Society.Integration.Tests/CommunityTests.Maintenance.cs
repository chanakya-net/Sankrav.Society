using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Sankrav.Society.Api.Communities;
using Sankrav.Society.Application.Features.Communities;

namespace Sankrav.Society.Integration.Tests;

public sealed partial class CommunityTests
{
    private static readonly string[] Flats = ["A-01", "B/2", "C-3", "D-4"];

    private static async Task<Dictionary<string, decimal?>> AmountsAsync(HttpClient http, Guid id, string search = "")
    {
        var page = await http.GetFromJsonAsync<CommunityOwnersPage>($"{Route}/{id}/owners{search}");
        return page!.Items.ToDictionary(row => row.UnitNumber, row => row.MonthlyMaintenance);
    }

    private static async Task AssertFailureAsync(HttpResponseMessage response, HttpStatusCode status, string code)
    {
        Assert.Equal(status, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(code, body.GetProperty("code").GetString());
    }

    [Fact]
    public async Task FillKeepsExistingAmountsReportsDifferencesAndLeavesOtherCommunitiesAlone()
    {
        using var admin = await CreateSut(Guid.NewGuid());
        var rows = Flats.Select(number => First with { UnitNumber = number }).ToArray();
        var id = (await CreateAsync(admin, Form with { Owners = rows })).Id;
        var untouched = (await CreateAsync(admin, Form with { Owners = [First] })).Id;
        var unit = $"{Route}/{id}/units/maintenance";
        var fill = $"{Route}/{id}/maintenance";
        Assert.All((await AmountsAsync(admin, id)).Values, Assert.Null);

        using var set = await admin.PutAsJsonAsync(unit, new UnitMaintenanceRequest(" b/2 ", 3500.50m));
        Assert.Equal(HttpStatusCode.OK, set.StatusCode);
        Assert.Equal(new UnitMaintenance("B/2", 3500.50m), await set.Content.ReadFromJsonAsync<UnitMaintenance>());
        Assert.Equal(HttpStatusCode.OK, (await admin.PutAsJsonAsync(unit, new UnitMaintenanceRequest("C-3", 2500m))).StatusCode);

        using var filled = await admin.PutAsJsonAsync(fill, new FillMaintenanceRequest(2500m));
        var result = await filled.Content.ReadFromJsonAsync<MaintenanceFill>();
        Assert.Equal(2, result!.FilledCount);
        Assert.Equal(1, result.KeptCount);
        Assert.Equal(new KeptMaintenance("B/2", 3500.50m), Assert.Single(result.Kept));
        var amounts = await AmountsAsync(admin, id);
        Assert.Equal([2500m, 3500.50m, 2500m, 2500m], Flats.Select(key => amounts[key]));
        Assert.Equal(3500.50m, Assert.Single(await AmountsAsync(admin, id, "?q=B/2")).Value);
        Assert.Null(Assert.Single(await AmountsAsync(admin, untouched)).Value);

        // Repeating a fill changes nothing and still reports the same difference.
        using var repeated = await admin.PutAsJsonAsync(fill, new FillMaintenanceRequest(2500m));
        var replay = await repeated.Content.ReadFromJsonAsync<MaintenanceFill>();
        Assert.Equal(0, replay!.FilledCount);
        Assert.Equal("B/2", Assert.Single(replay.Kept).UnitNumber);

        // A flat that was cleared, or added after a fill, is picked up by the next one.
        await admin.PutAsJsonAsync(unit, new UnitMaintenanceRequest("A-01", null));
        var later = new AddOwnersRequest(Guid.NewGuid(), [First with { UnitNumber = "E-5" }]);
        await admin.PostAsJsonAsync($"{Route}/{id}/owners", later);
        Assert.Null((await AmountsAsync(admin, id))["E-5"]);
        using var next = await admin.PutAsJsonAsync(fill, new FillMaintenanceRequest(0m));
        var zero = await next.Content.ReadFromJsonAsync<MaintenanceFill>();
        Assert.Equal(2, zero!.FilledCount);
        Assert.Equal(["B/2", "C-3", "D-4"], zero.Kept.Select(row => row.UnitNumber));
    }

    [Fact]
    public async Task FillCountsEveryDifferentAmountButListsOnlyTheFirst()
    {
        using var admin = await CreateSut(Guid.NewGuid());
        var id = (await CreateAsync(admin, Form with { Owners = [First] })).Id;
        await using var db = fixture.Database.Database();
        await db.Database.ExecuteSqlAsync($"""
            INSERT INTO society.units(community, unit_key, number, monthly_maintenance)
            SELECT {id}, 'T-' || n, 'T-' || n, 10 FROM generate_series(1000, 1000 + {FillMaintenanceHandler.MaxListed}) n
            """);

        using var filled = await admin.PutAsJsonAsync($"{Route}/{id}/maintenance", new FillMaintenanceRequest(20m));
        var result = await filled.Content.ReadFromJsonAsync<MaintenanceFill>();
        Assert.Equal(1, result!.FilledCount);
        Assert.Equal(FillMaintenanceHandler.MaxListed + 1, result.KeptCount);
        Assert.Equal(FillMaintenanceHandler.MaxListed, result.Kept.Length);
        Assert.Equal("T-1000", result.Kept[0].UnitNumber);
    }

    [Fact]
    public async Task MaintenanceChangesRejectOutsidersMembersInvalidAmountsAndUnknownFlats()
    {
        var actor = Guid.NewGuid();
        using var admin = await CreateSut(Guid.NewGuid());
        using var other = await CreateSut(actor);
        var id = (await CreateAsync(admin, Form with { Owners = [First] })).Id;
        var unit = $"{Route}/{id}/units/maintenance";
        var fill = $"{Route}/{id}/maintenance";
        var one = new UnitMaintenanceRequest("A-01", 1m);
        var all = new FillMaintenanceRequest(1m);
        await AssertFailureAsync(await other.PutAsJsonAsync(fill, all), HttpStatusCode.NotFound, "Community.Missing");
        await AssertFailureAsync(await other.PutAsJsonAsync(unit, one), HttpStatusCode.NotFound, "Community.Missing");
        await using var db = fixture.Database.Database();
        await db.Database.ExecuteSqlAsync($"INSERT INTO society.memberships VALUES ({id},{actor})");
        await AssertFailureAsync(await other.PutAsJsonAsync(fill, all), HttpStatusCode.Forbidden, "Community.Denied");
        await AssertFailureAsync(await other.PutAsJsonAsync(unit, one), HttpStatusCode.Forbidden, "Community.Denied");

        foreach (var amount in new decimal?[] { null, -1m, 1.005m, 100_000_000m })
        {
            using var invalid = await admin.PutAsJsonAsync(fill, new FillMaintenanceRequest(amount));
            await AssertFailureAsync(invalid, HttpStatusCode.BadRequest, "Community.InvalidMaintenance");
        }

        using var unknown = await admin.PutAsJsonAsync(unit, one with { UnitNumber = "Z-9" });
        await AssertFailureAsync(unknown, HttpStatusCode.NotFound, "Community.UnitMissing");
        using var blank = await admin.PutAsJsonAsync(unit, one with { UnitNumber = " " });
        await AssertFailureAsync(blank, HttpStatusCode.BadRequest, "Community.InvalidMaintenance");
        await admin.PutAsJsonAsync(unit, one);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PutAsJsonAsync(unit, new { unitNumber = "A-01" })).StatusCode);
        Assert.Equal(1m, Assert.Single(await AmountsAsync(admin, id)).Value);

        admin.DefaultRequestHeaders.Remove("X-CSRF");
        await AssertFailureAsync(await admin.PutAsJsonAsync(unit, one), HttpStatusCode.Forbidden, "Community.Csrf");
        await AssertFailureAsync(await admin.PutAsJsonAsync(fill, all), HttpStatusCode.Forbidden, "Community.Csrf");
    }
}
