using Sankrav.Society.Api.Communities;
using System.Security.Cryptography.X509Certificates;
using Sankrav.Society.Api.Login;
using FluentValidation;
using JasperFx;
using Sankrav.Society.Api;
using Sankrav.Society.Application.Features.Health;
using Sankrav.Society.Shared.Web.Messaging;
using Wolverine;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddCommunityApi();
var login = builder.Configuration.GetSection("Login");
using var certificate = login.Exists()
    ? X509Certificate2.CreateFromPemFile(login.Required("Certificate"), login.Required("PrivateKey"))
    : null;
using var protection = login.Exists()
    ? X509Certificate2.CreateFromPemFile(login.Required("ProtectionCertificate"), login.Required("ProtectionKey"))
    : null;
var trust = builder.AddLogin(certificate, protection);
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddHealthChecks().AddCheck<DispatchHealthCheck>("dispatch");
builder.Services.AddValidatorsFromAssembly(typeof(CheckReadiness).Assembly, includeInternalTypes: true);
builder.Services.AddSankravSocietyWolverine(typeof(Program).Assembly, options =>
{
    options.Discovery.IncludeAssembly(typeof(CheckReadiness).Assembly);
});

var app = builder.Build();
app.UseLogin(trust);
app.MapControllers();
app.MapHealthChecks("/health");
if (args.FirstOrDefault() == "codegen")
{
    return await app.RunJasperFxCommands(args);
}

await app.RunAsync();
return 0;
