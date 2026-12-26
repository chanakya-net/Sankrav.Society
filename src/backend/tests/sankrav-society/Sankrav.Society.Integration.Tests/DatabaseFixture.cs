using Microsoft.EntityFrameworkCore;
using Npgsql;
using Sankrav.Society.Infrastructure.Login;
using Testcontainers.PostgreSql;

namespace Sankrav.Society.Integration.Tests;

public sealed class DatabaseFixture : IAsyncLifetime
{
    private readonly PostgreSqlContainer _postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
    public string ConnectionString => _postgres.GetConnectionString();
    public LoginDatabase Database() => new(new DbContextOptionsBuilder<LoginDatabase>()
        .UseNpgsql(ConnectionString).Options);

    public async ValueTask InitializeAsync()
    {
        await _postgres.StartAsync();
        await using var conn = new NpgsqlConnection(ConnectionString);
        await conn.OpenAsync();
        await using var migration = new NpgsqlCommand(await File.ReadAllTextAsync("001_login.sql"), conn);
        await migration.ExecuteNonQueryAsync();
    }

    public ValueTask DisposeAsync() => _postgres.DisposeAsync();
}
