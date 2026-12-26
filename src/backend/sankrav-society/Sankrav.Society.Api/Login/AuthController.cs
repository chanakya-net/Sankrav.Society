using System.Security.Cryptography;
using System.Text;
using ErrorOr;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Mvc;
using Sankrav.Identity.AspNetCore;
using Sankrav.Society.Application.Features.Login;
using Wolverine;

namespace Sankrav.Society.Api.Login;

[ApiController]
[Route("api/auth")]
public sealed class AuthController(IMessageBus bus, IAntiforgery csrf) : ControllerBase
{
    internal const string Cookie = "__Host-Society";

    internal static string Hash(string secret) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(secret)));

    [HttpGet("csrf")]
    public IActionResult Csrf() => Ok(new { token = csrf.GetAndStoreTokens(HttpContext).RequestToken });

    [HttpGet("session")]
    public async Task<IActionResult> Session(CancellationToken ct)
    {
        if (Request.Cookies[Cookie] is not { Length: 43 } secret)
        {
            return Unauthorized();
        }

        var result = await bus.InvokeAsync<ErrorOr<Success>>(new ReadSession(Hash(secret)), ct);
        if (!result.IsError)
        {
            return Ok(new { authenticated = true });
        }

        return result.FirstError.Type == ErrorType.Unauthorized ? Unauthorized() : StatusCode(503);
    }

    [HttpPost("logout")]
    public async Task<IActionResult> Logout(CancellationToken ct)
    {
        if (!await csrf.IsRequestValidAsync(HttpContext))
        {
            return StatusCode(403);
        }

        if (Request.Cookies[Cookie] is { Length: 43 } secret)
        {
            await bus.InvokeAsync<Success>(new CloseSession(Hash(secret)), ct);
        }

        Response.Cookies.Delete(Cookie, new CookieOptions { Secure = true, Path = "/" });
        await HttpContext.CancelSankravIdentityAsync();
        return NoContent();
    }

    [HttpGet("/auth/identity/signed-out")]
    [HttpHead("/auth/identity/signed-out")]
    public IActionResult SignedOut() => HttpMethods.IsHead(Request.Method) ? NoContent() : LocalRedirect("/sign-in");
}
