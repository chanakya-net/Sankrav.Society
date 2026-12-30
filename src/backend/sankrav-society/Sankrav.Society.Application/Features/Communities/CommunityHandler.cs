using ErrorOr;
using FluentValidation;
using Sankrav.Society.Application.Common.Errors;
using Sankrav.Society.Domain;

namespace Sankrav.Society.Application.Features.Communities;

public sealed record ListCommunities(string SessionHash);
public sealed record GetCommunity(string SessionHash, Guid Id);
public sealed record CreateCommunity(string SessionHash, Guid RequestId, Registration Details, OwnerRow[]? Owners = null);
public sealed record RenameCommunity(string SessionHash, Guid Id, string Name, int Version);
public sealed record Receipt(Guid Community, byte[] Fingerprint);

public sealed class CreateCommunityValidator : AbstractValidator<CreateCommunity>
{
    public CreateCommunityValidator()
    {
        RuleFor(x => x.RequestId).NotEmpty();
        RuleFor(x => x.Owners).Custom(OwnerRow.Validate).When(x => x.Owners is { Length: > 0 });
        RuleFor(x => x.Details).NotNull().SetValidator(new RegistrationValidator());
    }
}

public sealed class RenameCommunityValidator : AbstractValidator<RenameCommunity>
{
    public RenameCommunityValidator()
    {
        RuleFor(x => x.Name).Must(RegistrationValidator.ValidName);
        RuleFor(x => x.Version).GreaterThan(0);
    }
}

public interface ICommunityStore
{
    Task<IAsyncDisposable> BeginAsync(CancellationToken ct);
    Task<bool> ScopeSessionAsync(string hash, Guid? target, CancellationToken ct);
    Task<bool> LockSessionAsync(string hash, Guid? target, CancellationToken ct);
    Task LockActorAsync(CancellationToken ct);
    Task LockMembershipAndRolesAsync(CancellationToken ct);
    Task LockCommunityAsync(CancellationToken ct);
    Task<Receipt?> ReceiptAsync(Guid requestId, CancellationToken ct);
    Task<Receipt?> OwnerReceiptAsync(Guid requestId, CancellationToken ct);
    Task<CommunityOwnersPage> ListOwnersPageAsync(int limit, string? after, string? query, CancellationToken ct);
    Task<string[]> ExistingUnitsAsync(string[] keys, CancellationToken ct);
    Task InsertOwnerReceiptAsync(Guid requestId, byte[] fingerprint, CancellationToken ct);
    Task InsertOwnersAsync(OwnerRow[] rows, CancellationToken ct);
    Task<OtherMaintenance> ListOtherMaintenanceAsync(decimal amount, int limit, CancellationToken ct);
    Task<int> FillMaintenanceAsync(decimal amount, CancellationToken ct);
    Task<UnitMaintenance?> SetMaintenanceAsync(string unitKey, decimal? amount, CancellationToken ct);
    Task SelectAsync(Guid id, CancellationToken ct);
    Task<Community[]> ListAsync(CancellationToken ct);
    Task<Community?> FindAsync(Guid id, CancellationToken ct);
    Task InsertAsync(Guid requestId, Guid id, Registration details, byte[] fingerprint, CancellationToken ct);
    Task<bool> RenameAsync(Guid id, string name, CancellationToken ct);
    Task CommitAsync(CancellationToken ct);
}

public static class CommunityHandler
{
    public static async Task<ErrorOr<Community[]>> Handle(ListCommunities query, ICommunityStore store, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(query);
        ArgumentNullException.ThrowIfNull(store);
        await using var tx = await store.BeginAsync(ct);
        if (!await store.ScopeSessionAsync(query.SessionHash, null, ct))
        {
            return Errors.Login.Invalid;
        }

        return await store.ListAsync(ct);
    }

    public static async Task<ErrorOr<Community>> Handle(GetCommunity query, ICommunityStore store, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(query);
        ArgumentNullException.ThrowIfNull(store);
        await using var tx = await store.BeginAsync(ct);
        if (!await store.ScopeSessionAsync(query.SessionHash, query.Id, ct))
        {
            return Errors.Login.Invalid;
        }

        var detail = await store.FindAsync(query.Id, ct);
        return detail is null ? Errors.Communities.Missing : detail;
    }

    public static async Task<ErrorOr<Community>> Handle(CreateCommunity command, ICommunityStore store, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(command);
        ArgumentNullException.ThrowIfNull(store);
        var details = command.Details.Normalize();
        var rows = command.Owners?.Select(row => row.Normalize()).ToArray() ?? [];
        var fingerprint = rows.Length == 0 ? details.Fingerprint() : OwnerRow.Fingerprint(rows, details);
        await using var tx = await store.BeginAsync(ct);
        if (!await store.LockSessionAsync(command.SessionHash, null, ct))
        {
            return Errors.Login.Invalid;
        }

        await store.LockActorAsync(ct);
        var receipt = await store.ReceiptAsync(command.RequestId, ct);
        if (receipt != null)
        {
            if (!receipt.Fingerprint.AsSpan().SequenceEqual(fingerprint))
            {
                return Errors.Communities.Reused;
            }

            await store.SelectAsync(receipt.Community, ct);
            var existing = await store.FindAsync(receipt.Community, ct);
            return existing is null ? Errors.Communities.Missing : existing;
        }

        var id = Guid.NewGuid();
        await store.SelectAsync(id, ct);
        await store.InsertAsync(command.RequestId, id, details, fingerprint, ct);
        if (rows.Length > 0)
        {
            await store.InsertOwnersAsync(rows, ct);
        }

        await store.CommitAsync(ct);
        return new Community(id, details.Name, [Community.Administrator], 1);
    }

    public static async Task<ErrorOr<Community>> Handle(RenameCommunity command, ICommunityStore store, CancellationToken ct)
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

        if (!detail.CanRename)
        {
            return Errors.Communities.Denied;
        }

        if (detail.Version != command.Version)
        {
            return Errors.Communities.Stale;
        }

        var name = command.Name.Trim();
        if (!await store.RenameAsync(command.Id, name, ct))
        {
            return Errors.Communities.Stale;
        }

        await store.CommitAsync(ct);
        return detail with { Name = name, Version = detail.Version + 1 };
    }
}
