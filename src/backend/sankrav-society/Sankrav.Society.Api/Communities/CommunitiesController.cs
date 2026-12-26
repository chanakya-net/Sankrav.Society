using ErrorOr;
using FluentValidation;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Mvc;
using Sankrav.Society.Api.Login;
using Sankrav.Society.Application.Common.Errors;
using Sankrav.Society.Application.Features.Communities;
using Sankrav.Society.Application.Features.Login;
using Sankrav.Society.Domain;
using Wolverine;

namespace Sankrav.Society.Api.Communities;

public sealed record RegisterRequest(
    Guid RequestId, string Name, string Address, string StateCode, string PinCode, string ContactPhone, string ContactEmail);
public sealed record RenameRequest(string Name, int Version);

[ApiController]
[Route("api/communities")]
[RequestSizeLimit(16384)]
public sealed class CommunitiesController(IMessageBus bus, IAntiforgery csrf, SessionAccess access) : ControllerBase
{
    [HttpGet]
    public Task<IActionResult> List(CancellationToken ct) =>
        DispatchAsync<Community[]>(hash => new ListCommunities(hash), ct);

    [HttpGet("{id:guid}")]
    public Task<IActionResult> Get(Guid id, CancellationToken ct) =>
        DispatchAsync<Community>(hash => new GetCommunity(hash, id), ct);

    [HttpPost]
    public Task<IActionResult> Create(RegisterRequest request, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(request);
        var details = new Registration(
            request.Name,
            request.Address,
            request.StateCode,
            request.PinCode,
            request.ContactPhone,
            request.ContactEmail);
        return DispatchAsync<Community>(hash => new CreateCommunity(hash, request.RequestId, details), ct);
    }

    [HttpPatch("{id:guid}")]
    public Task<IActionResult> Rename(Guid id, RenameRequest request, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(request);
        return DispatchAsync<Community>(hash => new RenameCommunity(hash, id, request.Name, request.Version), ct);
    }

    private async Task<IActionResult> DispatchAsync<T>(Func<string, object> message, CancellationToken ct)
    {
        if (Request.Cookies[AuthController.Cookie] is not { Length: 43 } secret)
        {
            return Unauthorized();
        }

        if (!HttpMethods.IsGet(Request.Method) && !await csrf.IsRequestValidAsync(HttpContext))
        {
            return Failure(Errors.Communities.Csrf);
        }

        var hash = AuthController.Hash(secret);
        var session = await access.CheckProviderAsync(hash, ct);
        if (session.IsError)
        {
            return Failure(session.FirstError);
        }

        try
        {
            var result = await bus.InvokeAsync<ErrorOr<T>>(message(hash), ct);
            if (result.IsError)
            {
                return Failure(result.FirstError);
            }

            if (result.Value is Community detail && HttpMethods.IsPost(Request.Method))
            {
                return CreatedAtAction(nameof(Get), new { id = detail.Id }, detail);
            }

            if (result.Value is Community[] list)
            {
                return Ok(list.Select(item => new { item.Id, item.Name, item.Roles }));
            }

            return Ok(result.Value);
        }
        catch (ValidationException)
        {
            return BadRequest();
        }
    }

    private ObjectResult Failure(Error error) => StatusCode(error.Type switch
    {
        ErrorType.Unauthorized => 401,
        ErrorType.Forbidden => 403,
        ErrorType.NotFound => 404,
        ErrorType.Conflict => 409,
        _ => 503
    }, new { error.Code });
}
