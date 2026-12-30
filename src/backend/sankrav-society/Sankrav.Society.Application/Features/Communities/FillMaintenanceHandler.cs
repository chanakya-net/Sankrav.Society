using ErrorOr;
using FluentValidation;
using Sankrav.Society.Application.Common.Errors;
using Sankrav.Society.Domain;

namespace Sankrav.Society.Application.Features.Communities;

public sealed record FillMaintenance(string SessionHash, Guid Id, decimal? Amount);

public sealed record KeptMaintenance(string UnitNumber, decimal Amount);

/// <summary>How many flats differ from an amount, with only the first of them listed.</summary>
public sealed record OtherMaintenance(int Count, KeptMaintenance[] Listed);

public sealed record MaintenanceFill(int FilledCount, int KeptCount, KeptMaintenance[] Kept);

public sealed class FillMaintenanceValidator : AbstractValidator<FillMaintenance>
{
    public FillMaintenanceValidator()
    {
        RuleFor(x => x.Amount)
            .Must(amount => amount is { } value && MonthlyMaintenance.IsValid(value))
            .OverridePropertyName("amount");
    }
}

public static class FillMaintenanceHandler
{
    public const int MaxListed = 500;

    public static async Task<ErrorOr<MaintenanceFill>> Handle(FillMaintenance command, ICommunityStore store, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(command);
        ArgumentNullException.ThrowIfNull(store);
        if (command.Amount is not { } amount)
        {
            return Errors.Communities.InvalidMaintenance(["amount"]);
        }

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

        // Amounts already set are never overwritten. Report the ones that differ so they can be reviewed.
        var kept = await store.ListOtherMaintenanceAsync(amount, MaxListed, ct);
        var filled = await store.FillMaintenanceAsync(amount, ct);
        await store.CommitAsync(ct);
        return new MaintenanceFill(filled, kept.Count, kept.Listed);
    }
}
