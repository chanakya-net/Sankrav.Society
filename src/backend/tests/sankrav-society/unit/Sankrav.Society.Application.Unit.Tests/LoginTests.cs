using NSubstitute;
using Sankrav.Society.Application.Features.Login;

namespace Sankrav.Society.Application.Unit.Tests;

public sealed class LoginTests
{
    [Fact]
    public async Task ConcurrentRevocationDuringProviderRequestDeniesReadAndAdmission()
    {
        var user = new Evidence("issuer", "user", "sid", 1, 123);
        var store = Substitute.For<ISessionStore>();
        var ct = TestContext.Current.CancellationToken;
        store.FindAsync("s", ct).Returns(user, (Evidence?)null);
        var checks = Substitute.For<ISessionVerifier>();
        var now = DateTimeOffset.UtcNow;
        var valid = new VerifiedSession(now, now.AddMinutes(1));
        checks.VerifyAsync(user, ct).Returns(Task.FromResult<ErrorOr.ErrorOr<VerifiedSession>>(valid));
        Assert.True((await LoginHandler.Handle(new ReadSession("s"), store, new SessionAccess(store, checks), ct)).IsError);
        Assert.True((await LoginHandler.Handle(new OpenSession(user, "s"), store, checks, ct)).IsError);
    }

    [Fact]
    public void CommandsRejectMissingEvidenceAndMalformedHandles()
    {
        var validator = new OpenSessionValidator();
        Assert.False(validator.Validate(new OpenSession(null!, "short")).IsValid);
        Assert.False(validator.Validate(new OpenSession(new("", "", "", 0, 0), "short")).IsValid);
        Assert.False(new CloseSessionValidator().Validate(new CloseSession("short")).IsValid);
        Assert.False(new ReadSessionValidator().Validate(new ReadSession("short")).IsValid);
    }
}
