using System.Security.Cryptography;
using System.Text.Json;
using FluentValidation;

namespace Sankrav.Society.Application.Features.Communities;

public sealed record OwnerRow(string UnitNumber, string OwnerName, string Mobile, string? Email = null)
{
    public string UnitKey => ToUnitKey(UnitNumber);

    internal static string ToUnitKey(string unitNumber) => unitNumber.Trim().ToUpperInvariant();

    internal static bool ValidUnitNumber(string unitNumber) =>
        RegistrationValidator.ValidName(unitNumber) && unitNumber.Trim().Length <= 40;

    public OwnerRow Normalize()
    {
        var phone = Registration.CompactPhone(Mobile);
        return new OwnerRow(UnitNumber.Trim(), OwnerName.Trim(), phone.Length == 10 ? "+91" + phone : phone,
            string.IsNullOrWhiteSpace(Email) ? null : Email.Trim());
    }

    internal static byte[] Fingerprint(OwnerRow[] owners, Registration? details = null) =>
        SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new { details, owners }));

    internal static void Validate<T>(OwnerRow[]? rows, ValidationContext<T> context)
    {
        if (rows is not { Length: >= 1 and <= 100 })
        {
            context.AddFailure("owners", "Invalid count.");
            return;
        }

        var seen = new HashSet<string>(StringComparer.Ordinal);
        for (var i = 0; i < rows.Length; i++)
        {
            var row = rows[i];
            var prefix = $"owners[{i}]";
            if (row == null)
            {
                context.AddFailure(prefix, "Missing row.");
                continue;
            }

            if (!ValidUnitNumber(row.UnitNumber) || !seen.Add(row.UnitKey))
            {
                context.AddFailure(prefix + ".unitNumber", "Invalid or duplicate unit.");
            }

            if (!RegistrationValidator.ValidName(row.OwnerName))
            {
                context.AddFailure(prefix + ".ownerName", "Invalid owner.");
            }

            if (row.Mobile == null || !RegistrationValidator.Phone().IsMatch(Registration.CompactPhone(row.Mobile)))
            {
                context.AddFailure(prefix + ".mobile", "Invalid mobile.");
            }

            if (row.Email != null && (row.Email.Any(char.IsControl) || row.Email.Trim().Length > 254
                || (!string.IsNullOrWhiteSpace(row.Email) && !RegistrationValidator.Email().IsMatch(row.Email.Trim()))))
            {
                context.AddFailure(prefix + ".email", "Invalid email.");
            }
        }
    }
}
