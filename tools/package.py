"""Build a reproducible VSIX with the Python standard library."""
import json
from pathlib import Path
from xml.sax.saxutils import escape
from zipfile import ZipFile, ZipInfo, ZIP_STORED

root = Path(__file__).resolve().parents[1]
pkg = json.loads((root / 'package.json').read_bytes())
target = root / 'dist' / f"codex-ide-{pkg['version']}.vsix"
target.parent.mkdir(exist_ok=True)

types = """<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="json" ContentType="application/json"/>
<Default Extension="js" ContentType="application/javascript"/>
<Default Extension="md" ContentType="text/markdown"/>
<Default Extension="vsixmanifest" ContentType="text/xml"/>
</Types>"""
manifest = f"""<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
<Metadata>
<Identity Language="en-US" Id="{pkg['name']}" Version="{pkg['version']}" Publisher="{pkg['publisher']}"/>
<DisplayName>{escape(pkg['displayName'])}</DisplayName>
<Description xml:space="preserve">{escape(pkg['description'])}</Description>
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
</Assets></PackageManifest>"""

patches = json.loads((root / 'patches/manifest.json').read_bytes())
files = ['package.json', 'extension.js', 'lib/patcher.js', 'README.md', 'patches/manifest.json']
files.extend(sorted({'patches/' + op['source'] for row in patches['files']
                     for op in row['edits'] if 'source' in op}))

def add(archive, name, data):
    info = ZipInfo(name)
    info.create_system = 3
    info.external_attr = 0o100644 << 16
    archive.writestr(info, data, compress_type=ZIP_STORED)

with ZipFile(target, 'w') as archive:
    add(archive, '[Content_Types].xml', types)
    add(archive, 'extension.vsixmanifest', manifest)
    for name in files:
        add(archive, 'extension/' + name, (root / name).read_bytes())
print(target)
