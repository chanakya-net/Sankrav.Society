using Sankrav.Identity.Client;
using Sankrav.Society.Infrastructure.Login;

namespace Sankrav.Society.Api.Login;

internal sealed partial class LoginWorker(
    IServiceScopeFactory scopes, IdentityRuntime runtime, ILogger<LoginWorker> logger, TimeProvider clock) : BackgroundService
{
    [LoggerMessage(Level = LogLevel.Warning, Message = "Login maintenance failed for {Operation}. Retrying on the next cycle.")]
    private static partial void Delayed(ILogger logger, string operation);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(30), clock);
        do
        {
            await RunAsync(nameof(Maintenance.CleanAsync), work => work.CleanAsync(stoppingToken), stoppingToken);
            foreach (var connection in runtime.Active)
            {
                var client = connection.ProductClient;
                await RunAsync(nameof(Maintenance.SendAsync), work => work.SendAsync(client, stoppingToken), stoppingToken);
                await RunAsync(nameof(Maintenance.ReconcileAsync), work => work.ReconcileAsync(client, stoppingToken), stoppingToken);
            }
        } while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    private async Task RunAsync(string operation, Func<Maintenance, Task> execute, CancellationToken ct)
    {
        try
        {
            await using var scope = scopes.CreateAsyncScope();
            await execute(scope.ServiceProvider.GetRequiredService<Maintenance>());
        }
        catch (Exception ex) when (ex is IdentityClientException or System.Data.Common.DbException
            or HttpRequestException or TimeoutException or OperationCanceledException && !ct.IsCancellationRequested)
        {
            Delayed(logger, operation);
        }
    }
}
