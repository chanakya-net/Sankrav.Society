using Sankrav.Society.Application.Features.Communities;

namespace Sankrav.Society.Application.Unit.Tests;

public sealed class RegistrationTests
{
    private static RegistrationValidator CreateSut() => new();
    private static Registration Valid => new("Avenue", "Road", "IN-AP", "500001", "1234567890", "me@example.com");

    [Fact]
    public void EveryFieldIsRequiredAndBounded()
    {
        var validator = CreateSut();
        var input = Valid;
        Assert.True(validator.Validate(input).IsValid);
        Assert.True(validator.Validate(input with { Name = new string('n', 120), Address = new string('a', 500) }).IsValid);
        Assert.False(validator.Validate(input with { Name = new string('n', 121) }).IsValid);
        Assert.False(validator.Validate(input with { Name = "no\nlines" }).IsValid);
        Assert.False(validator.Validate(input with { Address = new string('a', 501) }).IsValid);
        Assert.False(validator.Validate(input with { Address = "bad\0address" }).IsValid);
        Assert.False(validator.Validate(input with { StateCode = "IN-ZZ" }).IsValid);
        Assert.False(validator.Validate(input with { PinCode = "000001" }).IsValid);
        Assert.True(validator.Validate(input with { ContactPhone = " 98765 43210 " }).IsValid);
        Assert.False(validator.Validate(input with { ContactPhone = null! }).IsValid);
        Assert.False(validator.Validate(input with { ContactPhone = "+442071234567" }).IsValid);
        Assert.False(validator.Validate(input with { ContactEmail = "not-an-email" }).IsValid);
        Assert.False(validator.Validate(input with { ContactEmail = "me@example" }).IsValid);
        Assert.False(validator.Validate(input with { ContactEmail = "n <me@example.org>" }).IsValid);
        Assert.False(validator.Validate(input with { ContactEmail = new string('a', 255) + "@example.org" }).IsValid);
        Assert.False(validator.Validate(input with { ContactEmail = "me@\nexample.org" }).IsValid);
        var missing = new Registration("", "", "", "", "", "");
        Assert.Equal(6, validator.Validate(missing).Errors.Count);
    }

    [Fact]
    public void NormalizationPreservesSignificantContactValues()
    {
        var details = Valid;
        var normalized = details.Normalize();
        Assert.Equal("+911234567890", normalized.ContactPhone);
        Assert.Equal(normalized, (details with { ContactPhone = "+91 12345-67890", Name = " Avenue " }).Normalize());
        Assert.NotEqual(normalized.Fingerprint(), (normalized with { PinCode = "500002" }).Fingerprint());
    }
}
