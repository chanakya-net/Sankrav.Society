using ErrorOr;
using FluentValidation;
using Sankrav.Society.Application.Common.Errors;

namespace Sankrav.Society.Application.Features.Login;

public sealed record Evidence(string Issuer, string Subject, string Sid, long Revision, long AuthTime);
public sealed record VerifiedSession(DateTimeOffset Evaluated, DateTimeOffset Expires);
public sealed record OpenSession(Evidence Identity, string Hash);
public sealed record ReadSession(string Hash);
public sealed record CloseSession(string Hash);

public interface ISessionStore
{
    Task<bool> OpenAsync(OpenSession command, VerifiedSession status, CancellationToken ct);
    Task<Evidence?> FindAsync(string hash, CancellationToken ct);
    Task RevokeAsync(string hash, CancellationToken ct);
}

public interface ISessionVerifier
{
    Task<ErrorOr<VerifiedSession>> VerifyAsync(Evidence identity, CancellationToken ct);
}

public sealed class OpenSessionValidator : AbstractValidator<OpenSession>
{
    public OpenSessionValidator()
    {
        RuleFor(x => x.Hash).NotEmpty().Length(64);
        RuleFor(x => x.Identity).NotNull().ChildRules(user =>
        {
            user.RuleFor(x => x.Issuer).NotEmpty();
            user.RuleFor(x => x.Subject).NotEmpty();
            user.RuleFor(x => x.Sid).NotEmpty();
            user.RuleFor(x => x.Revision).GreaterThan(0);
            user.RuleFor(x => x.AuthTime).GreaterThan(0);
        });
    }
}

public sealed class ReadSessionValidator : AbstractValidator<ReadSession>
{
    public ReadSessionValidator() => RuleFor(x => x.Hash).NotEmpty().Length(64);
}

public sealed class CloseSessionValidator : AbstractValidator<CloseSession>
{
    public CloseSessionValidator()
    {
        RuleFor(x => x.Hash).NotEmpty().Length(64);
    }
}

public static class LoginHandler
{
    public static async Task<ErrorOr<VerifiedSession>> Handle(
        OpenSession command, ISessionStore store, ISessionVerifier verifier, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(command);
        ArgumentNullException.ThrowIfNull(store);
        ArgumentNullException.ThrowIfNull(verifier);
        var result = await verifier.VerifyAsync(command.Identity, ct);
        if (result.IsError)
        {
            return result;
        }

        return await store.OpenAsync(command, result.Value, ct) ? result : Errors.Login.Invalid;
    }

    public static async Task<ErrorOr<Success>> Handle(
        ReadSession query, ISessionStore store, ISessionVerifier verifier, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(query);
        ArgumentNullException.ThrowIfNull(store);
        var identity = await store.FindAsync(query.Hash, ct);
        if (identity is null)
        {
            return Errors.Login.Invalid;
        }

        ArgumentNullException.ThrowIfNull(verifier);
        var status = await verifier.VerifyAsync(identity, ct);
        if (status.IsError)
        {
            return status.FirstError;
        }

        // A local logout or receiver may have committed during the provider call.
        return await store.FindAsync(query.Hash, ct) is null ? Errors.Login.Invalid : Result.Success;
    }

    public static async Task<Success> Handle(CloseSession command, ISessionStore store, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(command);
        ArgumentNullException.ThrowIfNull(store);
        await store.RevokeAsync(command.Hash, ct);
        return Result.Success;
    }
}
