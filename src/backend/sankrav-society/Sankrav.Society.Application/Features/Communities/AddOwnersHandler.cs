using ErrorOr;
using FluentValidation;
using Sankrav.Society.Application.Common.Errors;
using Sankrav.Society.Domain;

namespace Sankrav.Society.Application.Features.Communities;

public sealed record AddOwners(string SessionHash, Guid Id, Guid RequestId, OwnerRow[] Owners);

public sealed class AddOwnersValidator : AbstractValidator<AddOwners>
{
    public AddOwnersValidator()
    {
        RuleFor(x => x.RequestId).NotEmpty();
        RuleFor(x => x.Owners).Custom(OwnerRow.Validate);
    }
}

public static class AddOwnersHandler
{
    public static async Task<ErrorOr<Community>> Handle(AddOwners command, ICommunityStore store, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(command);
        ArgumentNullException.ThrowIfNull(store);
        var rows = command.Owners.Select(row => row.Normalize()).ToArray();
        var fingerprint = OwnerRow.Fingerprint(rows);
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

        var receipt = await store.OwnerReceiptAsync(command.RequestId, ct);
        if (receipt != null)
        {
            if (!receipt.Fingerprint.AsSpan().SequenceEqual(fingerprint))
            {
                return Errors.Communities.Reused;
            }

            return detail;
        }

        var keys = rows.Select(row => row.UnitKey).ToArray();
        var existing = await store.ExistingUnitsAsync(keys, ct);
        if (existing.Length > 0)
        {
            var fields = keys.Index().Where(pair => existing.Contains(pair.Item, StringComparer.Ordinal))
                .Select(pair => $"owners[{pair.Index}].unitNumber").ToArray();
            return Errors.Communities.UnitExists(fields);
        }

        await store.InsertOwnerReceiptAsync(command.RequestId, fingerprint, ct);
        await store.InsertOwnersAsync(rows, ct);
        await store.CommitAsync(ct);
        return detail;
    }
}
