using NSubstitute;
using Sankrav.Society.Application.Common.Errors;
using Sankrav.Society.Application.Features.Communities;
using Sankrav.Society.Domain;

namespace Sankrav.Society.Application.Unit.Tests;

public sealed class MaintenanceTests
{
    private static readonly Guid Id = Guid.NewGuid();
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static ICommunityStore CreateSut(params string[] roles)
    {
        var store = Substitute.For<ICommunityStore>();
        store.BeginAsync(Ct).Returns(Substitute.For<IAsyncDisposable>());
        store.LockSessionAsync("session", Id, Ct).Returns(true);
        store.FindAsync(Id, Ct).Returns(new Community(Id, "Park", roles, 1));
        return store;
    }

    [Fact]
    public async Task FillReportsKeptAmountsAndCommitsOnce()
    {
        var store = CreateSut(Community.Administrator);
        var kept = new[] { new KeptMaintenance("A-101", 3500m) };
        store.ListOtherMaintenanceAsync(2500m, FillMaintenanceHandler.MaxListed, Ct).Returns(new OtherMaintenance(501, kept));
        store.FillMaintenanceAsync(2500m, Ct).Returns(4);
        var result = await FillMaintenanceHandler.Handle(new FillMaintenance("session", Id, 2500m), store, Ct);
        Assert.Equal(4, result.Value.FilledCount);
        Assert.Equal(501, result.Value.KeptCount);
        Assert.Equal(kept, result.Value.Kept);
        await store.Received(1).CommitAsync(Ct);

        var missing = await FillMaintenanceHandler.Handle(new FillMaintenance("session", Id, null), store, Ct);
        Assert.Equal("Community.InvalidMaintenance", missing.FirstError.Code);
        await store.Received(1).FillMaintenanceAsync(Arg.Any<decimal>(), Ct);
    }

    [Fact]
    public async Task SettingOneFlatNormalizesItsKeyReturnsTheStoredFlatAndRejectsUnknownFlatsWithoutCommitting()
    {
        var store = CreateSut(Community.Administrator);
        store.SetMaintenanceAsync("A-101", null, Ct).Returns(new UnitMaintenance("A-101", null));
        var cleared = await SetUnitMaintenanceHandler.Handle(new SetUnitMaintenance("session", Id, " a-101 ", null), store, Ct);
        Assert.Equal(new UnitMaintenance("A-101", null), cleared.Value);
        await store.Received(1).CommitAsync(Ct);

        store.ClearReceivedCalls();
        var missing = await SetUnitMaintenanceHandler.Handle(new SetUnitMaintenance("session", Id, "Z", 1m), store, Ct);
        Assert.Equal(Errors.Communities.UnitMissing, missing.FirstError);
        await store.DidNotReceive().CommitAsync(Ct);
    }

    [Fact]
    public async Task ChangesRequireAValidSessionMembershipAndAdministratorRole()
    {
        var fill = new FillMaintenance("session", Id, 1m);
        var set = new SetUnitMaintenance("session", Id, "A", 1m);
        var member = CreateSut("Owner");
        Assert.Equal(Errors.Communities.Denied, (await FillMaintenanceHandler.Handle(fill, member, Ct)).FirstError);
        Assert.Equal(Errors.Communities.Denied, (await SetUnitMaintenanceHandler.Handle(set, member, Ct)).FirstError);

        var outsider = CreateSut();
        outsider.FindAsync(Id, Ct).Returns((Community?)null);
        Assert.Equal(Errors.Communities.Missing, (await FillMaintenanceHandler.Handle(fill, outsider, Ct)).FirstError);
        Assert.Equal(Errors.Communities.Missing, (await SetUnitMaintenanceHandler.Handle(set, outsider, Ct)).FirstError);

        var expired = CreateSut(Community.Administrator);
        expired.LockSessionAsync("session", Id, Ct).Returns(false);
        Assert.Equal(Errors.Login.Invalid, (await FillMaintenanceHandler.Handle(fill, expired, Ct)).FirstError);
        Assert.Equal(Errors.Login.Invalid, (await SetUnitMaintenanceHandler.Handle(set, expired, Ct)).FirstError);

        foreach (var store in new[] { member, outsider, expired })
        {
            await store.DidNotReceive().FillMaintenanceAsync(Arg.Any<decimal>(), Ct);
            await store.DidNotReceive().SetMaintenanceAsync(Arg.Any<string>(), Arg.Any<decimal?>(), Ct);
        }
    }

    [Fact]
    public void ValidatorsRequireAFillAmountButAllowClearingOneFlat()
    {
        var fill = new FillMaintenanceValidator();
        Assert.True(fill.Validate(new FillMaintenance("s", Id, 0m)).IsValid);
        Assert.Equal("amount", Assert.Single(fill.Validate(new FillMaintenance("s", Id, null)).Errors).PropertyName);
        Assert.False(fill.Validate(new FillMaintenance("s", Id, 1.005m)).IsValid);

        var set = new SetUnitMaintenanceValidator();
        Assert.True(set.Validate(new SetUnitMaintenance("s", Id, "A-101", null)).IsValid);
        var invalid = set.Validate(new SetUnitMaintenance("s", Id, new string('A', 41), -1m));
        Assert.Equal(["unitNumber", "amount"], invalid.Errors.Select(error => error.PropertyName));
    }
}
