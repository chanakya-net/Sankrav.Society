using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Time.Testing;
using NSubstitute;
using Sankrav.Identity.Client;
using Sankrav.Identity.Contracts;

namespace Sankrav.Society.Integration.Tests;

public sealed class LoginFixture : WebApplicationFactory<Program>, IAsyncLifetime
{
    public const string Origin = "https://society.test";
    public const string Issuer = "https://issuer.test";
    public const string Receiver = "https://receiver.test";
    public const string Subject = "smoke";
    private readonly DatabaseFixture _database = new();
    private readonly DirectoryInfo _keys = Directory.CreateTempSubdirectory();
    public IProductIdentityClient Client { get; } = Substitute.For<IProductIdentityClient>();
    public IIdentityProtocolClient Protocol { get; } = Substitute.For<IIdentityProtocolClient>();
    public FakeTimeProvider Clock { get; } = new(DateTimeOffset.UtcNow);
    public bool FailSnapshot { get; set; }
    public bool FailSmoke { get; set; }
    public TaskCompletionSource Failed { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
    public TaskCompletionSource Retried { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
    public async ValueTask InitializeAsync()
    {
        await _database.InitializeAsync();
        await Services.GetRequiredService<IdentityRuntime>().RefreshAsync(CancellationToken.None);
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        ArgumentNullException.ThrowIfNull(builder);
        using var rsa = RSA.Create(2048);
        var request = new CertificateRequest("CN=society.test", rsa, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
        using var certificate = request.CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddDays(1));
        string cert = Path.Combine(_keys.FullName, "cert.pem");
        string key = Path.Combine(_keys.FullName, "key.pem");
        File.WriteAllText(cert, certificate.ExportCertificatePem());
        File.WriteAllText(key, rsa.ExportPkcs8PrivateKeyPem());
        builder.UseSetting("ConnectionStrings:Society", _database.ConnectionString);
        builder.UseSetting("Login:Issuer", Issuer);
        builder.UseSetting("Login:Publisher", "https://publisher.test");
        builder.UseSetting("Login:Workload", "society-api");
        builder.UseSetting("Login:PublicOrigin", Origin);
        builder.UseSetting("Login:ReceiverOrigin", Receiver);
        builder.UseSetting("Login:Certificate", cert);
        builder.UseSetting("Login:PrivateKey", key);
        builder.UseSetting("Login:ProtectionCertificate", cert);
        builder.UseSetting("Login:ProtectionKey", key);
        builder.UseSetting("Login:KeyDirectory", _keys.FullName);
        builder.UseSetting("Login:SmokeSubject", Subject);
        builder.ConfigureServices(services =>
        {
            services.AddHttpClient("SankravBinding").ConfigurePrimaryHttpMessageHandler(() => new Publisher(this));
            services.AddHttpClient("SankravIdentity").ConfigurePrimaryHttpMessageHandler(() => new Publisher(this));
            services.AddSingleton<TimeProvider>(Clock);
            services.AddSingleton(Client);
            services.AddSingleton(Protocol);
        });
    }

    public override async ValueTask DisposeAsync()
    {
        await base.DisposeAsync();
        await _database.DisposeAsync();
        _keys.Delete(true);
    }

    private sealed class Publisher(LoginFixture fixture) : HttpMessageHandler
    {
        private static readonly string[] Names = ["identity--code-redemption--web", "identity--status-query--society",
            "identity--product-signal--society", "identity--event-delivery--society"];

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var path = request.RequestUri!.AbsolutePath;
            if (path == "/api/v1/snapshot")
            {
                if (fixture.FailSnapshot)
                {
                    fixture.Failed.TrySetResult();
                    return Task.FromResult(new HttpResponseMessage(HttpStatusCode.ServiceUnavailable));
                }

                if (fixture.Failed.Task.IsCompleted)
                {
                    fixture.Retried.TrySetResult();
                }

                return Task.FromResult(new HttpResponseMessage { Content = JsonContent.Create(new Snapshot([])) });
            }
            if (path.EndsWith("/ack", StringComparison.Ordinal))
            {
                var status = fixture.FailSmoke ? HttpStatusCode.ServiceUnavailable : HttpStatusCode.NoContent;
                return Task.FromResult(new HttpResponseMessage(status));
            }

            if (path != "/binding")
            {
                return Task.FromResult(new HttpResponseMessage { Content = new StringContent(path.Split('/')[^1].PadRight(64, 'x')) });
            }

            var binding = new
            {
                candidateId = Guid.Parse("74df85f0-ffbe-4f52-92ad-79666ac1a31c"),
                workload = "society-api",
                generation = 1,
                active = true,
                issuer = Issuer,
                product = "society",
                clientId = "web",
                redirectUri = Origin + "/auth/identity/callback",
                logoutUri = Origin + "/auth/identity/signed-out",
                eventEndpoint = Receiver + "/internal/identity/events",
                backchannelLogoutUri = Receiver + "/internal/identity/backchannel-logout",
                scopes = new[] { "openid" },
                invitations = false,
                eventConfirmation = false,
                versions = Names.ToDictionary(x => x,
                    x => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(x.PadRight(64, 'x')))))
            };
            return Task.FromResult(new HttpResponseMessage { Content = JsonContent.Create(new[] { binding }) });
        }
    }
}
