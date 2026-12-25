using ErrorOr;

namespace Sankrav.Society.Application.Features.Health;

public sealed record CheckReadiness;

public sealed class CheckReadinessHandler
{
    public static ErrorOr<Success> Handle(CheckReadiness query)
    {
        ArgumentNullException.ThrowIfNull(query);
        return Result.Success;
    }
}
