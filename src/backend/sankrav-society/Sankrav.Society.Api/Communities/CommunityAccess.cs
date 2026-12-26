using ErrorOr;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using Sankrav.Society.Api.Login;
using Sankrav.Society.Application.Common.Errors;
using Sankrav.Society.Application.Features.Login;

namespace Sankrav.Society.Api.Communities;

// One instance per request. Verify before MVC reads or validates the registration body.
public sealed class CommunityAccess(IAntiforgery csrf, SessionAccess sessions) : IAsyncAuthorizationFilter
{
    public string SessionHash { get; private set; } = string.Empty;

    public async Task OnAuthorizationAsync(AuthorizationFilterContext context)
    {
        ArgumentNullException.ThrowIfNull(context);
        var http = context.HttpContext;
        if (http.Request.Cookies[AuthController.Cookie] is not { Length: 43 } secret)
        {
            context.Result = new UnauthorizedResult();
            return;
        }

        if (!HttpMethods.IsGet(http.Request.Method) && !await csrf.IsRequestValidAsync(http))
        {
            context.Result = Failure(Errors.Communities.Csrf);
            return;
        }

        var hash = AuthController.Hash(secret);
        var session = await sessions.CheckProviderAsync(hash, http.RequestAborted);
        if (session.IsError)
        {
            context.Result = Failure(session.FirstError);
            return;
        }

        SessionHash = hash;
    }

    internal static ObjectResult Failure(Error error) => new(new { error.Code })
    {
        StatusCode = error.Type switch
        {
            ErrorType.Unauthorized => 401,
            ErrorType.Forbidden => 403,
            ErrorType.NotFound => 404,
            ErrorType.Conflict => 409,
            _ => 503
        }
    };
}
