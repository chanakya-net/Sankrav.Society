namespace Sankrav.Society.Domain;

public sealed record Community(Guid Id, string Name, string[] Roles, int Version)
{
    public const string Administrator = "Administrator";
    public bool CanRename => Roles.Contains(Administrator, StringComparer.Ordinal);
}
