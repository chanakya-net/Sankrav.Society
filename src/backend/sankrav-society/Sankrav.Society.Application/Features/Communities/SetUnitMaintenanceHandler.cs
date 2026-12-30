using ErrorOr;
using FluentValidation;
using Sankrav.Society.Application.Common.Errors;
using Sankrav.Society.Domain;

namespace Sankrav.Society.Application.Features.Communities;

public sealed record SetUnitMaintenance(string SessionHash, Guid Id, string UnitNumber, decimal? Amount);

public sealed record UnitMaintenance(string UnitNumber, decimal? Amount);

public sealed class SetUnitMaintenanceValidator : AbstractValidator<SetUnitMaintenance>
{
    public SetUnitMaintenanceValidator()
    {
        RuleFor(x => x.UnitNumber).Must(OwnerRow.ValidUnitNumber).OverridePropertyName("unitNumber");
        RuleFor(x => x.Amount)
            .Must(amount => amount is not { } value || MonthlyMaintenance.IsValid(value))
            .OverridePropertyName("amount");
    }
}

public static class SetUnitMaintenanceHandler
{
    public static async Task<ErrorOr<UnitMaintenance>> Handle(SetUnitMaintenance command, ICommunityStore store, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(command);
        ArgumentNullException.ThrowIfNull(store);
        await using var tx = await store.BeginAsync(ct);
        if (!await store.LockSessionAsync(command.SessionHash, command.Id, ct))
        {
            return Errors.Login.Invalid;
        }

        await store.LockMembershipAndRolesAsync(ct);
        await store.LockCommunityAsync(ct);
        var detail = await store.FindAsync(command.Id, ct);
        if (detail == null)
        {
            return Errors.Communities.Missing;
        }

        if (!detail.Roles.Contains(Community.Administrator, StringComparer.Ordinal))
        {
            return Errors.Communities.Denied;
        }

        var saved = await store.SetMaintenanceAsync(OwnerRow.ToUnitKey(command.UnitNumber), command.Amount, ct);
        if (saved == null)
        {
            return Errors.Communities.UnitMissing;
        }

        await store.CommitAsync(ct);
        return saved;
    }
}
