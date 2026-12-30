using Microsoft.EntityFrameworkCore;
using Npgsql;
using Sankrav.Society.Infrastructure.Login;
using Testcontainers.PostgreSql;

namespace Sankrav.Society.Integration.Tests;

public sealed class DatabaseFixture : IAsyncLifetime
{
    private readonly PostgreSqlContainer _postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
    public string ConnectionString => _postgres.GetConnectionString();
    public string Runtime => new NpgsqlConnectionStringBuilder(ConnectionString)
    {
        Username = "society_runtime",
        Password = "fixture"
    }.ConnectionString;

    public LoginDatabase Database() => new(new DbContextOptionsBuilder<LoginDatabase>()
        .UseNpgsql(ConnectionString).Options);

    public async ValueTask InitializeAsync()
    {
        await _postgres.StartAsync();
        await using var conn = new NpgsqlConnection(ConnectionString);
        await conn.OpenAsync();
        await using var migration = new NpgsqlCommand(await File.ReadAllTextAsync("001_login.sql"), conn);
        await migration.ExecuteNonQueryAsync();
        migration.CommandText = await File.ReadAllTextAsync("002_communities.sql");
        await migration.ExecuteNonQueryAsync();
        migration.CommandText = await File.ReadAllTextAsync("003_signal_retries.sql");
        await migration.ExecuteNonQueryAsync();
        migration.CommandText = await File.ReadAllTextAsync("003_owners.sql");
        await migration.ExecuteNonQueryAsync();
        migration.CommandText = await File.ReadAllTextAsync("004_owners_rls_plan.sql");
        await migration.ExecuteNonQueryAsync();
        migration.CommandText = await File.ReadAllTextAsync("005_owners_unit_key_collation.sql");
        await migration.ExecuteNonQueryAsync();
        migration.CommandText = await File.ReadAllTextAsync("006_maintenance.sql");
        await migration.ExecuteNonQueryAsync();
        migration.CommandText = """
            CREATE ROLE society_runtime LOGIN PASSWORD 'fixture';
            GRANT USAGE ON SCHEMA society_login TO society_runtime;
            GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA society_login TO society_runtime;
            """;
        await migration.ExecuteNonQueryAsync();
        migration.CommandText = (await File.ReadAllTextAsync("002_communities_grants.sql")
            + await File.ReadAllTextAsync("003_owners_grants.sql")
            + await File.ReadAllTextAsync("006_maintenance_grants.sql"))
            .Replace(":\"runtime\"", "society_runtime", StringComparison.Ordinal);
        await migration.ExecuteNonQueryAsync();
    }

    public ValueTask DisposeAsync() => _postgres.DisposeAsync();
}
