using Microsoft.AspNetCore.Mvc.Testing;

namespace Sankrav.Society.Integration.Tests;

public sealed class HealthTests
{
    [Theory]
    [InlineData("Login:Certificate")]
    [InlineData("Login:PrivateKey")]
    public async Task PartialLoginConfigurationFailsClosed(string setting)
    {
        await using var factory = new WebApplicationFactory<Program>();
        await using var host = factory.WithWebHostBuilder(b => b.UseSetting(setting, "missing"));
        Assert.Throws<InvalidOperationException>(() => host.Services);
    }

    [Fact]
    public async Task HealthyHostRespondsToProbes()
    {
        await using var host = new WebApplicationFactory<Program>();
        using var client = host.CreateClient();
        using var response = await client.GetAsync(new Uri("/health", UriKind.Relative), TestContext.Current.CancellationToken);

        Assert.Equal(System.Net.HttpStatusCode.OK, response.StatusCode);
        using var login = await client.GetAsync(new Uri("/api/auth/session", UriKind.Relative), TestContext.Current.CancellationToken);
        Assert.Equal(System.Net.HttpStatusCode.ServiceUnavailable, login.StatusCode);
    }
}
