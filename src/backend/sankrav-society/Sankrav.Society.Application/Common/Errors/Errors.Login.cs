using ErrorOr;

namespace Sankrav.Society.Application.Common.Errors;

public static partial class Errors
{
    public static class Login
    {
        public static Error Invalid => Error.Unauthorized("Login.Invalid", "Sign in again.");
        public static Error Unavailable => Error.Failure("Login.Unavailable", "Session verification unavailable.");
    }
}
