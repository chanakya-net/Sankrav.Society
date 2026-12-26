using System.Security.Cryptography.X509Certificates;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Sankrav.Identity.AspNetCore;
using Sankrav.Identity.Client;
using Sankrav.Society.Application.Features.Login;
using Sankrav.Society.Infrastructure.Login;

namespace Sankrav.Society.Api.Login;

internal static class LoginHosting
{
    internal static string Required(this IConfigurationSection login, string key)
    {
        var value = login[key];
        return string.IsNullOrWhiteSpace(value) ? throw new InvalidOperationException("Missing Login:" + key) : value;
    }

    internal static IdentityBindingTrust? AddLogin(
        this WebApplicationBuilder builder, X509Certificate2? certificate, X509Certificate2? protection)
    {
        var services = builder.Services;
        var config = builder.Configuration;
        builder.Logging.AddFilter("Microsoft.AspNetCore", LogLevel.Warning);
        builder.Logging.AddFilter("Microsoft.EntityFrameworkCore.Database.Command", LogLevel.None);
        services.AddAntiforgery(options =>
        {
            options.Cookie.Name = "__Host-Society-Csrf";
            options.Cookie.Path = "/";
            options.Cookie.HttpOnly = true;
            options.Cookie.SameSite = SameSiteMode.Strict;
            options.HeaderName = "X-CSRF";
            options.Cookie.SecurePolicy = CookieSecurePolicy.Always;
        });
        services.AddDbContext<LoginDatabase>(options => options.UseNpgsql(config.GetConnectionString("Society")));
        services.AddScoped<ISessionStore, SessionStore>();
        services.AddScoped<ISessionVerifier>(sp => ActivatorUtilities.CreateInstance<SessionVerifier>(sp));
        if (!config.GetSection("Login").Exists())
        {
            return null;
        }

        ArgumentNullException.ThrowIfNull(certificate);
        ArgumentNullException.ThrowIfNull(protection);
        return ConfigureIdentity(services, config, certificate, protection);
    }

    private static IdentityBindingTrust ConfigureIdentity(
        IServiceCollection services, ConfigurationManager config, X509Certificate2 certificate, X509Certificate2 protection)
    {
        string Required(string name) => config.GetSection("Login").Required(name);
        ArgumentException.ThrowIfNullOrWhiteSpace(config.GetConnectionString("Society"));
        var trust = new IdentityBindingTrust(Required("Issuer"), Required("Publisher"), Required("Workload"),
            [Required("PublicOrigin")], Required("ReceiverOrigin"));

        services.AddDataProtection().SetApplicationName("Sankrav.Society")
            .PersistKeysToFileSystem(new DirectoryInfo(Required("KeyDirectory")))
            .ProtectKeysWithCertificate(protection).UnprotectKeysWithAnyCertificate(protection);
        services.AddRuntimeSankravIdentity(trust, certificate, new(["/app"], "/sign-in", "/sign-in"));
        services.AddScoped<IIdentityAttemptStore, Attempts>();
        services.AddScoped<IIdentityCompletion, Completion>();
        services.AddScoped<IIdentityFailureCompletion, Completion>();
        services.AddScoped<IIdentityInbox, AccountInbox>();
        services.AddScoped<Maintenance>();
        services.AddHostedService<LoginWorker>();
        return trust;
    }

    internal static void UseLogin(this WebApplication app, IdentityBindingTrust? trust)
    {
        app.Use(async (http, next) =>
        {
            var request = http.Request;
            if (request.Path == "/health")
            {
                await next();
                return;
            }

            http.Response.Headers.CacheControl = "no-cache, no-store";
            http.Response.Headers.Pragma = "no-cache";
            http.Response.Headers["Referrer-Policy"] = "no-referrer";
            if (trust == null)
            {
                http.Response.StatusCode = 503;
                return;
            }

            var expected = request.Path.StartsWithSegments("/internal") ? trust.ReceiverOrigin : trust.PublicOrigins[0];
            if (!request.IsHttps || !string.Equals("https://" + request.Host.Value, expected, StringComparison.OrdinalIgnoreCase))
            {
                http.Response.StatusCode = 400;
                return;
            }

            try
            {
                await next();
            }
            catch (FluentValidation.ValidationException) when (!http.Response.HasStarted)
            {
                http.Response.StatusCode = 401;
            }
            catch (Exception ex) when (ex is IdentityClientException or System.Data.Common.DbException
                or HttpRequestException or TimeoutException or OperationCanceledException && !http.Response.HasStarted)
            {
                http.Response.StatusCode = 503;
            }
        });
        if (trust != null)
        {
            app.MapRuntimeSankravIdentity();
        }
    }
}
