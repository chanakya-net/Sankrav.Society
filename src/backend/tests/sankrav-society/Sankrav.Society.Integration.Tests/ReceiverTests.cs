using System.Net;
using System.Text;
using Microsoft.Extensions.DependencyInjection;
using Sankrav.Identity.Client;
using Sankrav.Identity.Contracts;

namespace Sankrav.Society.Integration.Tests;

public sealed class ReceiverTests(LoginFixture fixture) : IClassFixture<LoginFixture>
{
    [Fact]
    public async Task PrivateIngressRequiresBothDeliveryCredentialAndValidSignature()
    {
        using var http = fixture.CreateClient(new() { BaseAddress = new Uri(LoginFixture.Receiver) });
        http.DefaultRequestHeaders.Add("X-Sankrav-Client", "web");
        const string events = "/internal/identity/events";
        const string logout = "/internal/identity/backchannel-logout";
        using var body = new StringContent("invalid", Encoding.ASCII, "application/sankrav-events+jwt");
        using var form = new StringContent("logout_token=invalid", Encoding.ASCII, "application/x-www-form-urlencoded");
        Assert.Equal(HttpStatusCode.Unauthorized, (await http.PostAsync(events, body)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await http.PostAsync(logout, form)).StatusCode);
        http.DefaultRequestHeaders.Authorization = new("Bearer", "identity--event-delivery--society".PadRight(64, 'x'));
        Assert.Equal(HttpStatusCode.BadRequest, (await http.PostAsync(events, body)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await http.PostAsync(logout, form)).StatusCode);
    }

    [Fact]
    public async Task SnapshotOutageIsRetriedOnNextCycle()
    {
        fixture.FailSnapshot = true;
        fixture.Clock.Advance(TimeSpan.FromSeconds(30));
        await fixture.Failed.Task.WaitAsync(TimeSpan.FromSeconds(5), TestContext.Current.CancellationToken);
        fixture.FailSnapshot = false;
        fixture.Clock.Advance(TimeSpan.FromSeconds(30));
        await fixture.Retried.Task.WaitAsync(TimeSpan.FromSeconds(5), TestContext.Current.CancellationToken);
    }

    [Fact]
    public async Task RuntimeSnapshotCanBeReadWithoutAnHttpRequest()
    {
        var runtime = fixture.Services.GetRequiredService<IdentityRuntime>();
        var connection = Assert.Single(runtime.Active);
        Assert.NotSame(fixture.Client, connection.ProductClient);
        var snapshot = await connection.ProductClient.ReadSnapshotAsync(new SnapshotRequest(0, 500), TestContext.Current.CancellationToken);
        Assert.Empty(snapshot.Items);
    }
}
