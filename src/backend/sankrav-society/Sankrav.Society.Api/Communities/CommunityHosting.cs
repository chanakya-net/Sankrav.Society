using Microsoft.AspNetCore.Mvc;
using Sankrav.Society.Application.Features.Communities;
using Sankrav.Society.Application.Features.Login;
using Sankrav.Society.Infrastructure.Communities;

namespace Sankrav.Society.Api.Communities;

internal static class CommunityHosting
{
    internal static void AddCommunityApi(this IServiceCollection services)
    {
        // The default validation response can echo submitted contact details.
        services.AddControllers().ConfigureApiBehaviorOptions(options =>
            options.InvalidModelStateResponseFactory = _ => new BadRequestResult());
        services.AddScoped<SessionAccess>();
        services.AddScoped<CommunityAccess>();
        services.AddScoped<ICommunityStore, CommunityStore>();
    }
}
