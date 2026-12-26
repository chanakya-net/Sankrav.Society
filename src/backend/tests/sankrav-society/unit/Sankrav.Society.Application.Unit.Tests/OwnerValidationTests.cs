using Sankrav.Society.Application.Features.Communities;

namespace Sankrav.Society.Application.Unit.Tests;

public sealed class OwnerValidationTests
{
    private static AddOwnersValidator CreateSut() => new();

    [Fact]
    public void ReportsMissingAndMalformedRowsByIndex()
    {
        var malformed = new OwnerRow(new string('A', 41), " \t", "001", "a\nb@example.com");
        var invalid = new AddOwners("session", Guid.NewGuid(), Guid.NewGuid(), [null!, malformed]);
        var result = CreateSut().Validate(invalid);
        Assert.Equal(["owners[0]", "owners[1].unitNumber", "owners[1].ownerName", "owners[1].mobile", "owners[1].email"],
            result.Errors.Select(error => error.PropertyName));
    }

    [Fact]
    public void OptionalEmailAndSharedPhoneDoNotPreventDistinctUnits()
    {
        var first = new OwnerRow("001", "Rao", "98765 43210");
        var next = new OwnerRow("01", "Dev", "+91-9876543210", " ");
        var batch = new AddOwners("session", Guid.NewGuid(), Guid.NewGuid(), [first, next]);
        Assert.True(CreateSut().Validate(batch).IsValid);
        Assert.Null(first.Normalize().Email);
        Assert.Null(next.Normalize().Email);
        Assert.Equal(first.Normalize().Mobile, next.Normalize().Mobile);
    }

    [Fact]
    public void AppliesSimpleInvariantUppercaseAndWhitespaceRulesConsistently()
    {
        var sigma = new OwnerRow("σ-1", "Rao", "9876543210");
        var finalSigma = new OwnerRow("ς-1", "Dev", "9876543211");
        var dupResult = CreateSut().Validate(new AddOwners("s", Guid.NewGuid(), Guid.NewGuid(), [sigma, finalSigma]));
        Assert.Equal(["owners[1].unitNumber"], dupResult.Errors.Select(e => e.PropertyName));

        var deseretLower = new OwnerRow("\U00010428-1", "Rao", "9876543210");
        var deseretUpper = new OwnerRow("\U00010400-1", "Dev", "9876543211");
        var deseretDup = CreateSut().Validate(new AddOwners("s", Guid.NewGuid(), Guid.NewGuid(), [deseretLower, deseretUpper]));
        Assert.Equal(["owners[1].unitNumber"], deseretDup.Errors.Select(e => e.PropertyName));

        var greekLower = new OwnerRow("\u1F80-1", "Rao", "9876543210");
        var greekTitle = new OwnerRow("\u1F88-1", "Dev", "9876543211");
        var greekDup = CreateSut().Validate(new AddOwners("s", Guid.NewGuid(), Guid.NewGuid(), [greekLower, greekTitle]));
        Assert.Equal(["owners[1].unitNumber"], greekDup.Errors.Select(e => e.PropertyName));

        var dotlessI = new OwnerRow("\u0131-1", "Sita", "9876543215");
        var asciiI = new OwnerRow("I-1", "Arjun", "9876543216");
        var kelvin = new OwnerRow("\u212A-1", "Rao", "9876543210");
        var asciiK = new OwnerRow("K-1", "Dev", "9876543211");
        var sharpS = new OwnerRow("ß-1", "Meera", "9876543212");
        var bom = new OwnerRow("\uFEFFA-1", "Kiran", "9876543213");
        var plainA = new OwnerRow("A-1", "Priya", "9876543214");
        var distinct = CreateSut().Validate(
            new AddOwners("s", Guid.NewGuid(), Guid.NewGuid(), [dotlessI, asciiI, kelvin, asciiK, sharpS, bom, plainA]));
        Assert.True(distinct.IsValid);
    }
}
