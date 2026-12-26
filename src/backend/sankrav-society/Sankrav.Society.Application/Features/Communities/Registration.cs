using System.Text.RegularExpressions;
using System.Security.Cryptography;
using System.Text.Json;
using FluentValidation;

namespace Sankrav.Society.Application.Features.Communities;

public sealed record Registration(string Name, string Address, string StateCode, string PinCode, string ContactPhone, string ContactEmail)
{
    public Registration Normalize()
    {
        var digits = CompactPhone(ContactPhone);
        return this with
        {
            Name = Name.Trim(),
            Address = Address.ReplaceLineEndings("\n").Trim(),
            ContactPhone = digits.Length == 10 ? "+91" + digits : digits,
            ContactEmail = ContactEmail.Trim()
        };
    }

    internal static string CompactPhone(string value) =>
        value.Replace(" ", "", StringComparison.Ordinal).Replace("-", "", StringComparison.Ordinal);

    public byte[] Fingerprint() => SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(
        new[] { Name, Address, StateCode, PinCode, ContactPhone, ContactEmail }));
}

public sealed partial class RegistrationValidator : AbstractValidator<Registration>
{
    private static readonly HashSet<string> States =
    [
        "IN-AN", "IN-AP", "IN-AR", "IN-AS", "IN-BR", "IN-CH", "IN-CG", "IN-DH", "IN-DL",
        "IN-GA", "IN-GJ", "IN-HR", "IN-HP", "IN-JK", "IN-JH", "IN-KA", "IN-KL", "IN-LA",
        "IN-LD", "IN-MP", "IN-MH", "IN-MN", "IN-ML", "IN-MZ", "IN-NL", "IN-OD", "IN-PY",
        "IN-PB", "IN-RJ", "IN-SK", "IN-TN", "IN-TG", "IN-TR", "IN-UP", "IN-UK", "IN-WB"
    ];

    public RegistrationValidator()
    {
        RuleFor(x => x.Name).Must(ValidName);
        RuleFor(x => x.Address).Must(value => !string.IsNullOrWhiteSpace(value)
            && value.ReplaceLineEndings("\n").Trim().Length <= 500
            && !value.Any(c => char.IsControl(c) && c is not ('\n' or '\r')));
        RuleFor(x => x.StateCode).Must(States.Contains);
        RuleFor(x => x.PinCode).NotNull().Matches(@"\A[1-9][0-9]{5}\z");
        RuleFor(x => x.ContactPhone).Must(value => value != null && Phone().IsMatch(Registration.CompactPhone(value)));
        RuleFor(x => x.ContactEmail).Must(value => !string.IsNullOrWhiteSpace(value)
            && !value.Any(char.IsControl)
            && value.Trim().Length <= 254
            && Email().IsMatch(value.Trim()));
    }

    [GeneratedRegex(@"\A(?:\+91)?[0-9]{10}\z")]
    internal static partial Regex Phone();

    // Match the form's dot-atom local part and DNS labels. Reject display names and consecutive dots.
    [GeneratedRegex(@"\A(?=.{1,64}@)[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@" +
        @"(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}\z")]
    internal static partial Regex Email();

    internal static bool ValidName(string value) =>
        !string.IsNullOrWhiteSpace(value) && value.Trim().Length <= 120 && !value.Any(char.IsControl);
}
