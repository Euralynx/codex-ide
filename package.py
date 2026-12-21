"""Build the VS Code extension using only the Python standard library."""
import json
from pathlib import Path
from xml.sax.saxutils import escape
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parent
DIST = ROOT / 'dist'
TYPES = """<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="json" ContentType="application/json"/>
<Default Extension="js" ContentType="application/javascript"/>
<Default Extension="md" ContentType="text/markdown"/>
<Default Extension="vsixmanifest" ContentType="text/xml"/>
<Override PartName="/extension/LICENSE" ContentType="text/plain"/>
</Types>"""


def build():
    pkg = json.loads((ROOT / 'package.json').read_bytes())
    title = pkg['displayName']
    manifest = f"""<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
<Metadata>
<Identity Language="en-US" Id="{pkg['name']}" Version="{pkg['version']}" Publisher="{pkg['publisher']}"/>
<DisplayName>{title}</DisplayName>
<Description xml:space="preserve">{escape(pkg['description'])}</Description>
<License>extension/LICENSE</License>
<Categories>Other</Categories>
<Properties>
<Property Id="Microsoft.VisualStudio.Code.Engine" Value="{pkg['engines']['vscode']}"/>
<Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="ui"/>
</Properties></Metadata>
<Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation>
<Dependencies/>
<Assets>
<Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/>
<Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true"/>
<Asset Type="Microsoft.VisualStudio.Services.Content.License" Path="extension/LICENSE" Addressable="true"/>
</Assets></PackageManifest>"""
    # VS Code strips relative image URLs from the extension details page.
    repo = pkg['repository']['url'].removesuffix('.git')
    raw = repo.replace('https://github.com/', 'https://raw.githubusercontent.com/')
    readme = (ROOT / 'README.md').read_text(encoding='utf-8')
    readme = readme.replace('](docs/', f"]({raw}/v{pkg['version']}/docs/")

    files = [ROOT / name for name in ('package.json', 'extension.js', 'LICENSE')]
    files.extend(sorted(ROOT.glob('package.nls*.json')))
    for folder in ('lib', 'patches'):
        files.extend(sorted((ROOT / folder).glob('*.js')))
    output = DIST / f"{title}-v{pkg['version']}.vsix"
    with ZipFile(output, 'w', compression=ZIP_DEFLATED) as archive:
        archive.writestr('[Content_Types].xml', TYPES)
        archive.writestr('extension.vsixmanifest', manifest)
        archive.writestr('extension/README.md', readme)
        for file in files:
            archive.write(file, 'extension/' + file.relative_to(ROOT).as_posix())
    print(output)


if __name__ == '__main__':
    DIST.mkdir(exist_ok=True)
    build()
