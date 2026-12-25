using System.Security.Cryptography;
using ErrorOr;
using Microsoft.AspNetCore.WebUtilities;
using Sankrav.Identity.AspNetCore;
using Sankrav.Identity.Client;
using Sankrav.Identity.Contracts;
using Sankrav.Society.Application.Features.Login;
using Wolverine;

namespace Sankrav.Society.Api.Login;

public sealed partial class Completion(
    IMessageBus bus,
    IdentityRuntime runtime,
    IdentityRuntimeConnection connection,
    IConfiguration configuration,
    ILogger<Completion> logger) : IIdentityCompletion, IIdentityFailureCompletion
{
    [LoggerMessage(Level = LogLevel.Warning, Message = "Smoke acknowledgement unavailable. Repeat the designated smoke login.")]
    private static partial void SmokeUnavailable(ILogger logger);

    public async Task<IResult> CompleteAsync(HttpContext context, IdentityResult verified, string returnPage, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(context);
        ArgumentNullException.ThrowIfNull(verified);
        var secret = WebEncoders.Base64UrlEncode(RandomNumberGenerator.GetBytes(32));
        var identity = new Evidence(verified.Iss, verified.Sub, verified.Sid, verified.SecurityRevision, verified.AuthTime);
        var command = new OpenSession(identity, AuthController.Hash(secret));
        var result = await bus.InvokeAsync<ErrorOr<VerifiedSession>>(command, ct);
        if (result.IsError)
        {
            return result.FirstError.Type == ErrorType.Unauthorized ? Results.Unauthorized() : Results.StatusCode(503);
        }

        var smoke = configuration["Login:SmokeSubject"];
        if (!string.IsNullOrWhiteSpace(smoke) && verified.Sub == smoke)
        {
            try
            {
                await runtime.ReportSmokeAsync(connection, true, ct);
            }
            catch (Exception ex) when (ex is IdentityClientException or HttpRequestException or TimeoutException
                or OperationCanceledException && !ct.IsCancellationRequested)
            {
                SmokeUnavailable(logger);
            }
        }

        context.Response.Cookies.Append(AuthController.Cookie, secret, new CookieOptions
        {
            HttpOnly = true,
            Secure = true,
            SameSite = SameSiteMode.Lax,
            Path = "/",
            Expires = result.Value.Expires
        });
        return Results.NoContent();
    }

    public Task<IResult> CompleteFailureAsync(HttpContext context, string returnPage, string errorCode, CancellationToken ct) =>
        Task.FromResult<IResult>(Results.Json(new { error = errorCode }, statusCode: errorCode == "unavailable" ? 503 : 401));
}
