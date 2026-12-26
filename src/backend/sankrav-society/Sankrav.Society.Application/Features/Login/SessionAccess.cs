using ErrorOr;
using Sankrav.Society.Application.Common.Errors;

namespace Sankrav.Society.Application.Features.Login;

// The caller must recheck the local session after this network operation, under its own transaction for writes.
public sealed class SessionAccess(ISessionStore store, ISessionVerifier verifier)
{
    public async Task<ErrorOr<VerifiedSession>> CheckProviderAsync(string hash, CancellationToken ct)
    {
        var identity = await store.FindAsync(hash, ct);
        return identity is null ? Errors.Login.Invalid : await verifier.VerifyAsync(identity, ct);
    }
}
