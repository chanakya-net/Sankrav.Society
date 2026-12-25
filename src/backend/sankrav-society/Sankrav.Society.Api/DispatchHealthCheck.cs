using ErrorOr;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Sankrav.Society.Application.Features.Health;
using Wolverine;

namespace Sankrav.Society.Api;

internal sealed class DispatchHealthCheck(IMessageBus bus) : IHealthCheck
{
    public async Task<HealthCheckResult> CheckHealthAsync(HealthCheckContext context, CancellationToken cancellationToken)
    {
        var ready = await bus.InvokeAsync<ErrorOr<Success>>(new CheckReadiness(), cancellationToken);
        return ready.IsError ? HealthCheckResult.Unhealthy() : HealthCheckResult.Healthy();
    }
}
