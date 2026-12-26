using ErrorOr;
using FluentValidation;
using Microsoft.AspNetCore.Mvc;
using Sankrav.Society.Application.Features.Communities;
using Sankrav.Society.Domain;
using Wolverine;

namespace Sankrav.Society.Api.Communities;

public sealed record RegisterRequest(
    Guid RequestId, string Name, string Address, string StateCode, string PinCode, string ContactPhone, string ContactEmail);
public sealed record RenameRequest(string Name, int Version);

[ApiController]
[ServiceFilter<CommunityAccess>]
[Route("api/communities")]
[RequestSizeLimit(16384)]
public sealed class CommunitiesController(IMessageBus bus, CommunityAccess access) : ControllerBase
{
    [HttpGet]
    public Task<IActionResult> List(CancellationToken ct) =>
        DispatchAsync<Community[]>(new ListCommunities(access.SessionHash), ct);

    [HttpGet("{id:guid}")]
    public Task<IActionResult> Get(Guid id, CancellationToken ct) =>
        DispatchAsync<Community>(new GetCommunity(access.SessionHash, id), ct);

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
        return DispatchAsync<Community>(new CreateCommunity(access.SessionHash, request.RequestId, details), ct);
    }

    [HttpPatch("{id:guid}")]
    public Task<IActionResult> Rename(Guid id, RenameRequest request, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(request);
        return DispatchAsync<Community>(new RenameCommunity(access.SessionHash, id, request.Name, request.Version), ct);
    }

    private async Task<IActionResult> DispatchAsync<T>(object message, CancellationToken ct)
    {
        try
        {
            var result = await bus.InvokeAsync<ErrorOr<T>>(message, ct);
            if (result.IsError)
            {
                return CommunityAccess.Failure(result.FirstError);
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
}
