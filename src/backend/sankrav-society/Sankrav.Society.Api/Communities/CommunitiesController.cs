using System.Text.Json.Serialization;
using ErrorOr;
using FluentValidation;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding.Validation;
using Sankrav.Society.Application.Common.Errors;
using Sankrav.Society.Application.Features.Communities;
using Sankrav.Society.Domain;
using Wolverine;

namespace Sankrav.Society.Api.Communities;

// Let FluentValidation report indexed owner fields, including missing values, without MVC echoing contacts.
public sealed record RegisterRequest(
    Guid RequestId, string Name, string Address, string StateCode, string PinCode, string ContactPhone, string ContactEmail,
    [ValidateNever] OwnerRow[]? Owners = null);
public sealed record AddOwnersRequest(Guid RequestId, [ValidateNever] OwnerRow[] Owners);
public sealed record RenameRequest(string Name, int Version);
public sealed record FillMaintenanceRequest(decimal? Amount);

// A null amount clears the flat, so a body that omits the amount must be rejected rather than read as null.
public sealed record UnitMaintenanceRequest(string UnitNumber, [property: JsonRequired] decimal? Amount);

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

    // 100 rows at up to six JSON bytes per UTF-16 code unit, plus registration and field names.
    private const int BatchLimit = 384 * 1024;

    [HttpPost]
    [RequestSizeLimit(BatchLimit)]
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
        return DispatchAsync<Community>(new CreateCommunity(access.SessionHash, request.RequestId, details, request.Owners), ct);
    }

    [HttpGet("{id:guid}/owners")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public Task<IActionResult> ListOwners(
        Guid id,
        [FromQuery] int limit = ListCommunityOwnersHandler.DefaultLimit,
        [FromQuery] string? after = null,
        [FromQuery] string? q = null,
        CancellationToken ct = default) =>
        DispatchAsync<CommunityOwnersPage>(new ListCommunityOwners(access.SessionHash, id, limit, after, q), ct);

    [HttpPost("{id:guid}/owners")]
    [RequestSizeLimit(BatchLimit)]
    public Task<IActionResult> AddOwnersToCommunity(Guid id, AddOwnersRequest request, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(request);
        return DispatchAsync<Community>(new AddOwners(access.SessionHash, id, request.RequestId, request.Owners), ct);
    }

    [HttpPut("{id:guid}/maintenance")]
    public Task<IActionResult> FillMonthlyMaintenance(Guid id, FillMaintenanceRequest request, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(request);
        return DispatchAsync<MaintenanceFill>(new FillMaintenance(access.SessionHash, id, request.Amount), ct);
    }

    [HttpPut("{id:guid}/units/maintenance")]
    public Task<IActionResult> SetFlatMaintenance(Guid id, UnitMaintenanceRequest request, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(request);
        return DispatchAsync<UnitMaintenance>(
            new SetUnitMaintenance(access.SessionHash, id, request.UnitNumber, request.Amount), ct);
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

            if (result.Value is Community detail && message is CreateCommunity)
            {
                return CreatedAtAction(nameof(Get), new { id = detail.Id }, detail);
            }

            if (result.Value is Community[] list)
            {
                return Ok(list.Select(item => new { item.Id, item.Name, item.Roles }));
            }

            return Ok(result.Value);
        }
        catch (ValidationException ex)
        {
            var fields = ex.Errors.Select(error => error.PropertyName)
                .Where(field => field.StartsWith("owners", StringComparison.Ordinal)).Distinct().ToArray();
            if (fields.Length > 0)
            {
                return CommunityAccess.Failure(Errors.Communities.InvalidOwners(fields));
            }

            if (message is FillMaintenance or SetUnitMaintenance)
            {
                var invalid = ex.Errors.Select(error => error.PropertyName).Distinct().ToArray();
                return CommunityAccess.Failure(Errors.Communities.InvalidMaintenance(invalid));
            }

            return BadRequest();
        }
    }
}
