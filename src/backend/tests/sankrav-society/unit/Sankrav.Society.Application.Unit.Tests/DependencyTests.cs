using System.Xml.Linq;

namespace Sankrav.Society.Application.Unit.Tests;

public sealed class DependencyTests
{
    [Theory]
    [InlineData("Sankrav.Society.Infrastructure")]
    [InlineData("Sankrav.Society.Api")]
    [InlineData("Sankrav.Society.Shared.Web")]
    public void LayerExcludesDirectReference(string forbiddenProject)
    {
        var project = XDocument.Load("Layer.csproj");
        var references = project.Descendants("ProjectReference")
            .Select(reference => Path.GetFileNameWithoutExtension((string?)reference.Attribute("Include")));

        Assert.DoesNotContain(forbiddenProject, references);
    }
}
