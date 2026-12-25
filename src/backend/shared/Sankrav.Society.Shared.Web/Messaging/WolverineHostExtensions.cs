using System.Reflection;
using JasperFx;
using JasperFx.CodeGeneration.Model;
using Wolverine;
using Wolverine.Configuration;
using Wolverine.FluentValidation;

namespace Sankrav.Society.Shared.Web.Messaging;

public static class WolverineHostExtensions
{
    public static IServiceCollection AddSankravSocietyWolverine(
        this IServiceCollection services,
        Assembly applicationAssembly,
        Action<WolverineOptions> configureHost)
    {
        ArgumentNullException.ThrowIfNull(applicationAssembly);
        ArgumentNullException.ThrowIfNull(configureHost);

        // Resolve generated handlers from the API assembly even when multiple hosts share a process.
        services.CritterStackDefaults(options => options.ApplicationAssembly = applicationAssembly);
        services.AddProductionWolverineCodeGeneration();

        // Manual discovery avoids scanning native binaries packaged by SkiaSharp and QuestPDF.
        services.AddWolverine(ExtensionDiscovery.ManualOnly, opts =>
        {
            // Resolve internal validators and repositories from the message scope, not a second root scope.
            opts.ServiceLocationPolicy = ServiceLocationPolicy.AllowedButWarn;
            opts.UseRuntimeCompilation();
            opts.UseFluentValidation(RegistrationBehavior.ExplicitRegistration);
            // Handler failure logs and span events can include request data.
            opts.Policies.MessageFailureLogLevel(LogLevel.None);
            // Exception messages can carry request data; the span keeps the error status and exception type only.
            opts.Tracking.RecordExceptionsOnSpans = false;
            configureHost(opts);
            opts.ApplicationAssembly = applicationAssembly;
        });
        return services;
    }
}
