namespace Sankrav.Society.Domain;

public static class MonthlyMaintenance
{
    public const decimal Maximum = 99_999_999.99m;

    public static bool IsValid(decimal amount) =>
        amount is >= 0 and <= Maximum && decimal.Round(amount, 2) == amount;
}
