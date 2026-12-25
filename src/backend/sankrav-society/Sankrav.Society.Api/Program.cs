using FluentValidation;
using JasperFx;
using Sankrav.Society.Api;
using Sankrav.Society.Application.Features.Health;
using Sankrav.Society.Shared.Web.Messaging;
using Wolverine;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddControllers();
builder.Services.AddHealthChecks().AddCheck<DispatchHealthCheck>("dispatch");
builder.Services.AddValidatorsFromAssembly(typeof(CheckReadiness).Assembly, includeInternalTypes: true);
builder.Services.AddSankravSocietyWolverine(typeof(Program).Assembly, options =>
{
    options.Discovery.IncludeAssembly(typeof(CheckReadiness).Assembly);
});

var app = builder.Build();
app.MapControllers();
app.MapHealthChecks("/health");
return await app.RunJasperFxCommands(args);
