using System.Globalization;

namespace Sankrav.Society.Domain.Unit.Tests;

public sealed class MonthlyMaintenanceTests
{
    [Theory]
    [InlineData("0", true)]
    [InlineData("2500.5", true)]
    [InlineData("2500.500", true)]
    [InlineData("99999999.99", true)]
    [InlineData("100000000", false)]
    [InlineData("-0.01", false)]
    [InlineData("1.005", false)]
    public void AcceptsNonNegativeAmountsInWholePaiseUpToTheMaximum(string amount, bool expected) =>
        Assert.Equal(expected, MonthlyMaintenance.IsValid(decimal.Parse(amount, CultureInfo.InvariantCulture)));
}
