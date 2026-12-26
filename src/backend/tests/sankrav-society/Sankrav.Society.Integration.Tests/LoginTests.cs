using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.WebUtilities;
using NSubstitute;
using Sankrav.Identity.Client;
using Sankrav.Identity.Contracts;

namespace Sankrav.Society.Integration.Tests;

public sealed class LoginTests(LoginFixture fixture) : IClassFixture<LoginFixture>
{
    private const string Tab = "abcdefghijklmnopqrstuvwxyz0123456789abcdefg";
    private const string Complete = "/auth/identity/complete";
    private const string Session = "/api/auth/session";
    private const string LogoutUrl = "/api/auth/logout";
    private static readonly object Proof = new { tabSecret = Tab };
    private static readonly object Start = new
    {
        tabDigest = WebEncoders.Base64UrlEncode(SHA256.HashData(Encoding.UTF8.GetBytes(Tab))),
        returnPage = "/app",
        requireMfa = true
    };

    private HttpClient CreateSut() => fixture.CreateClient(new()
    {
        BaseAddress = new Uri(LoginFixture.Origin),
        AllowAutoRedirect = false
    });

    private static async Task CsrfAsync(HttpClient http)
    {
        var json = await http.GetFromJsonAsync<JsonElement>("/api/auth/csrf");
        http.DefaultRequestHeaders.Remove("X-CSRF");
        http.DefaultRequestHeaders.Add("X-CSRF", json.GetProperty("token").GetString());
    }

    private async Task StartAsync(HttpClient http, bool mfa = true, bool providerFailure = false, long authTimeOffset = 0)
    {
        var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        fixture.Protocol.CreateAuthorizationAsync(Arg.Any<AuthorizationRequest>(), Arg.Any<CancellationToken>())
            .Returns(x => new Uri(LoginFixture.Issuer + "/authorize?state=" + x.Arg<AuthorizationRequest>().State));
        if (!providerFailure)
        {
            fixture.Protocol.RedeemAsync(Arg.Any<CodeRedemption>(), Arg.Any<CancellationToken>())
                .Returns(new IdentityResult(LoginFixture.Issuer, "web", LoginFixture.Subject, "sid", now, now + 300, "nonce",
                    now + authTimeOffset, mfa ? ["mfa", "totp"] : ["password"], 1));
        }
        await CsrfAsync(http);
        using var begin = await http.PostAsJsonAsync("/auth/identity/start", Start);
        begin.EnsureSuccessStatusCode();
        var url = (await begin.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("navigationUrl").GetString();
        var callback = "/auth/identity/callback" + new Uri(url!).Query + "&iss=" + LoginFixture.Issuer + "&code=one";
        using var redirect = await http.GetAsync(callback);
        Assert.Equal("/sign-in?complete=1", redirect.Headers.Location?.OriginalString);
        await CsrfAsync(http);
    }

    private void Status(bool active, int age = 0)
    {
        var now = DateTimeOffset.UtcNow;
        fixture.Client.CheckAsync(Arg.Any<StatusRequest>(), Arg.Any<CancellationToken>())
            .Returns(new StatusCheck([new(active, 1, now.AddHours(1).ToUnixTimeSeconds())], now.AddMinutes(-age)));
    }

    [Fact]
    public async Task SessionRequiresSingleUseProofAndActiveBinding()
    {
        using var http = CreateSut();
        Status(true);
        Assert.Equal(HttpStatusCode.Unauthorized, (await http.GetAsync(Session)).StatusCode);
        await StartAsync(http);
        using var result = await http.PostAsJsonAsync(Complete, Proof);
        Assert.Equal(HttpStatusCode.NoContent, result.StatusCode);
        var cookie = Assert.Single(result.Headers.GetValues("Set-Cookie"), c => c.StartsWith("__Host-Society=", StringComparison.Ordinal));
        Assert.Contains("secure", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("httponly", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("samesite=lax", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Equal(HttpStatusCode.Unauthorized, (await http.PostAsJsonAsync(Complete, Proof)).StatusCode);
        using var sessionResponse = await http.GetAsync(Session);
        Assert.Equal(HttpStatusCode.OK, sessionResponse.StatusCode);
        var sessionTag = (await sessionResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("sessionTag").GetString();
        Assert.False(string.IsNullOrEmpty(sessionTag));
        Status(true, 6);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await http.GetAsync(Session)).StatusCode);
        Status(false);
        Assert.Equal(HttpStatusCode.Unauthorized, (await http.GetAsync(Session)).StatusCode);
        Status(true);
        http.DefaultRequestHeaders.Add("X-Session-Tag", sessionTag);
        Assert.Equal(HttpStatusCode.NoContent, (await http.PostAsJsonAsync(LogoutUrl, new { })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await http.GetAsync(Session)).StatusCode);
        http.DefaultRequestHeaders.Add("Cookie", cookie.Split(';')[0]);
        Assert.Equal(HttpStatusCode.Unauthorized, (await http.GetAsync(Session)).StatusCode);
    }

    [Theory]
    [InlineData(false, 0, 401)]
    [InlineData(true, 0, 401)]
    [InlineData(true, 9, 503)]
    public async Task DenyInvalidEvidence(bool mfa, int age, int expected)
    {
        using var http = CreateSut();
        Status(false, age);
        await StartAsync(http, mfa);
        Assert.Equal(expected, (int)(await http.PostAsJsonAsync(Complete, Proof)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await http.GetAsync(Session)).StatusCode);
    }

    [Fact]
    public async Task ProviderFailureDoesNotIssueCookie()
    {
        using var http = CreateSut();
        fixture.Protocol.RedeemAsync(Arg.Any<CodeRedemption>(), Arg.Any<CancellationToken>())
            .Returns(Task.FromException<IdentityResult>(new IdentityClientException("unavailable")));
        await StartAsync(http, providerFailure: true);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await http.PostAsJsonAsync(Complete, Proof)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await http.GetAsync(Session)).StatusCode);
    }

    [Fact]
    public async Task InvalidEvidenceIsRedactedByValidationMiddleware()
    {
        using var http = CreateSut();
        Status(true);
        await StartAsync(http, authTimeOffset: -9000000000);
        using var response = await http.PostAsJsonAsync(Complete, Proof);
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        Assert.Empty(await response.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task LostSmokeAcknowledgementDoesNotUndoAdmission()
    {
        using var http = CreateSut();
        Status(true);
        await StartAsync(http);
        fixture.FailSmoke = true;
        try
        {
            Assert.Equal(HttpStatusCode.NoContent, (await http.PostAsJsonAsync(Complete, Proof)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await http.GetAsync(Session)).StatusCode);
        }
        finally
        {
            fixture.FailSmoke = false;
        }
    }

    [Theory]
    [InlineData("identity")]
    [InlineData("contact_required")]
    [InlineData("mfa_enrollment")]
    public async Task NormalizedFailuresDoNotDiscloseAuthenticationEvidence(string code)
    {
        using var scope = fixture.Services.CreateScope();
        var connection = Assert.Single(fixture.Services.GetRequiredService<IdentityRuntime>().Active);
        var completion = ActivatorUtilities.CreateInstance<Sankrav.Society.Api.Login.Completion>(scope.ServiceProvider, connection);
        var result = await completion.CompleteFailureAsync(new DefaultHttpContext(), "/app", code, TestContext.Current.CancellationToken);
        Assert.Equal(401, Assert.IsType<IStatusCodeHttpResult>(result, exactMatch: false).StatusCode);
    }

    [Fact]
    public async Task ProtectOriginsAndWrites()
    {
        using var http = CreateSut();
        http.DefaultRequestHeaders.Add("Cookie", "__Host-Society=short");
        Assert.Equal(HttpStatusCode.Unauthorized, (await http.GetAsync(Session)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await http.PostAsJsonAsync(LogoutUrl, new { })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await http.PostAsJsonAsync("/auth/identity/start", Start)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await http.GetAsync("http://society.test/api/auth/session")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await http.GetAsync(LoginFixture.Receiver + Session)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await http.GetAsync("/internal/identity/events")).StatusCode);
        Assert.Equal(HttpStatusCode.Redirect, (await http.GetAsync("/auth/identity/signed-out")).StatusCode);
        foreach (var url in new[] { "/auth/identity/signed-out", "/auth/identity/callback",
            LoginFixture.Receiver + "/internal/identity/events", LoginFixture.Receiver + "/internal/identity/backchannel-logout" })
        {
            using var probe = new HttpRequestMessage(HttpMethod.Head, url);
            Assert.Equal(HttpStatusCode.NoContent, (await http.SendAsync(probe)).StatusCode);
        }
        await CsrfAsync(http);
        Assert.Equal(HttpStatusCode.NoContent, (await http.PostAsJsonAsync(LogoutUrl, new { })).StatusCode);
    }

    [Fact]
    public async Task StaleSessionTagCannotRevokeReplacementSession()
    {
        using var http = CreateSut();
        Status(true);
        await StartAsync(http);
        Assert.Equal(HttpStatusCode.NoContent, (await http.PostAsJsonAsync(Complete, Proof)).StatusCode);
        var tagA = (await http.GetFromJsonAsync<JsonElement>(Session)).GetProperty("sessionTag").GetString();

        await StartAsync(http);
        Assert.Equal(HttpStatusCode.NoContent, (await http.PostAsJsonAsync(Complete, Proof)).StatusCode);
        var tagB = (await http.GetFromJsonAsync<JsonElement>(Session)).GetProperty("sessionTag").GetString();
        Assert.NotEqual(tagA, tagB);

        await CsrfAsync(http);
        http.DefaultRequestHeaders.Remove("X-Session-Tag");
        using var missingTag = await http.PostAsJsonAsync(LogoutUrl, new { });
        Assert.Equal(HttpStatusCode.Unauthorized, missingTag.StatusCode);
        Assert.False(missingTag.Headers.Contains("Set-Cookie"));

        http.DefaultRequestHeaders.Add("X-Session-Tag", tagA);
        using var staleLogout = await http.PostAsJsonAsync(LogoutUrl, new { });
        Assert.Equal(HttpStatusCode.Unauthorized, staleLogout.StatusCode);
        Assert.False(staleLogout.Headers.Contains("Set-Cookie"));

        using var stillActive = await http.GetAsync(Session);
        Assert.Equal(HttpStatusCode.OK, stillActive.StatusCode);
        Assert.Equal(tagB, (await stillActive.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("sessionTag").GetString());

        http.DefaultRequestHeaders.Remove("X-Session-Tag");
        http.DefaultRequestHeaders.Add("X-Session-Tag", tagB);
        Assert.Equal(HttpStatusCode.NoContent, (await http.PostAsJsonAsync(LogoutUrl, new { })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await http.GetAsync(Session)).StatusCode);
    }
}
