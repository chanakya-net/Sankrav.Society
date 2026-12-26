using ErrorOr;
using Sankrav.Identity.Client;
using Sankrav.Society.Application.Common.Errors;
using Sankrav.Society.Application.Features.Login;

namespace Sankrav.Society.Infrastructure.Login;

public sealed class SessionVerifier(IProductIdentityClient client, IdentityBindingTrust trust, TimeProvider clock) : ISessionVerifier
{
    public async Task<ErrorOr<VerifiedSession>> VerifyAsync(Evidence identity, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(identity);
        if (identity.Issuer != trust.Issuer)
        {
            return Errors.Login.Invalid;
        }

        var status = await client.CheckAsync(new([new(identity.Subject, identity.Sid)]), ct);
        var now = clock.GetUtcNow();
        if (status.EvaluatedAtUtc < now.AddMinutes(-5) || status.EvaluatedAtUtc > now.AddSeconds(60))
        {
            return Errors.Login.Unavailable;
        }

        if (status.Items is not [{ Active: true, ExpiresAt: long expiry } active]
            || active.Revision != identity.Revision || expiry <= now.ToUnixTimeSeconds())
        {
            return Errors.Login.Invalid;
        }

        return new VerifiedSession(status.EvaluatedAtUtc, DateTimeOffset.FromUnixTimeSeconds(expiry));
    }
}
