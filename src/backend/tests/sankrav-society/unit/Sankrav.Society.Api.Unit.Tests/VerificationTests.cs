using ErrorOr;
using NSubstitute;
using Sankrav.Identity.Client;
using Sankrav.Identity.Contracts;
using Sankrav.Society.Application.Features.Login;
using Sankrav.Society.Infrastructure.Login;

namespace Sankrav.Society.Api.Unit.Tests;

public sealed class VerificationTests
{
    [Theory]
    [InlineData("wrong", 0, 1, 60, ErrorType.Unauthorized)]
    [InlineData("issuer", 61, 1, 90, ErrorType.Failure)]
    [InlineData("issuer", -301, 1, 90, ErrorType.Failure)]
    [InlineData("issuer", 0, 2, 60, ErrorType.Unauthorized)]
    [InlineData("issuer", 0, 1, -1, ErrorType.Unauthorized)]
    public async Task RejectUntrustedSessionStatus(string issuer, int skew, long revision, int lifetime, ErrorType error)
    {
        var client = Substitute.For<IProductIdentityClient>();
        var clock = Substitute.For<TimeProvider>();
        var now = DateTimeOffset.UtcNow;
        clock.GetUtcNow().Returns(now);
        var trust = new IdentityBindingTrust("issuer", "", "", [], "");
        var verifier = new SessionVerifier(client, trust, clock);
        var status = new Status(true, revision, now.AddSeconds(lifetime).ToUnixTimeSeconds());
        client.CheckAsync(Arg.Any<StatusRequest>(), Arg.Any<CancellationToken>()).Returns(new StatusCheck([status], now.AddSeconds(skew)));
        var result = await verifier.VerifyAsync(new Evidence(issuer, "alice", "s", 1, 123), TestContext.Current.CancellationToken);
        Assert.Equal(error, result.FirstError.Type);
    }
}
