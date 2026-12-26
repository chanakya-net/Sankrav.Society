using ErrorOr;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Http.Metadata;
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

        var hasTagHeader = http.Request.Headers.TryGetValue(AuthController.SessionTagHeader, out var suppliedTag);
        var tagMatches = hasTagHeader
            && suppliedTag.Count == 1
            && AuthController.MatchesSessionTag(secret, suppliedTag.ToString());

        if (!HttpMethods.IsGet(http.Request.Method))
        {
            if (!tagMatches)
            {
                context.Result = new UnauthorizedResult();
                return;
            }

            if (!await csrf.IsRequestValidAsync(http))
            {
                context.Result = Failure(Errors.Communities.Csrf);
                return;
            }
        }
        else if (hasTagHeader && !tagMatches)
        {
            context.Result = new UnauthorizedResult();
            return;
        }

        // Enforce declared lengths before online verification and on hosts without a streaming limit feature.
        var limit = http.GetEndpoint()?.Metadata.GetMetadata<IRequestSizeLimitMetadata>()?.MaxRequestBodySize;
        if (http.Request.ContentLength > limit)
        {
            context.Result = new StatusCodeResult(StatusCodes.Status413PayloadTooLarge);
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

    internal static ObjectResult Failure(Error error) => new(
        error.Metadata?.TryGetValue("fields", out var fields) == true ? new { error.Code, fields } : new { error.Code })
    {
        StatusCode = error.Type switch
        {
            ErrorType.Validation => 400,
            ErrorType.Unauthorized => 401,
            ErrorType.Forbidden => 403,
            ErrorType.NotFound => 404,
            ErrorType.Conflict => 409,
            _ => 503
        }
    };
}
