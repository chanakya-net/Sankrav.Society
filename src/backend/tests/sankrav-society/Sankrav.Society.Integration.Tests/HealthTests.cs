using Microsoft.AspNetCore.Mvc.Testing;

namespace Sankrav.Society.Integration.Tests;

public sealed class HealthTests
{
    [Fact]
    public async Task HealthyHostRespondsToProbes()
    {
        await using var host = new WebApplicationFactory<Program>();
        using var client = host.CreateClient();
        using var response = await client.GetAsync(new Uri("/health", UriKind.Relative), TestContext.Current.CancellationToken);

        Assert.Equal(System.Net.HttpStatusCode.OK, response.StatusCode);
    }
}
