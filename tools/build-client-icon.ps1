param([string]$OutputPath = (Join-Path (Split-Path $PSScriptRoot -Parent) 'assets\normalized\momopet.ico'))
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework,PresentationCore,WindowsBase
# Code-native brand mark, rendered at each Windows icon size without cropping sprite assets.
$markup = @'
<Viewbox xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" Stretch="Uniform">
 <Canvas Width="128" Height="128">
  <Rectangle Width="128" Height="128" RadiusX="30" RadiusY="30" Fill="#966348"/>
  <Path Fill="#FFF5E5" Data="M 25,53 L 24,25 Q 25,20 31,24 L 47,37 Q 64,30 81,37 L 97,24 Q 103,20 104,27 L 103,54 Q 112,68 103,85 Q 96,100 64,101 Q 32,100 25,84 Q 17,68 25,53 Z"/>
  <Path Fill="#E9B793" Data="M 31,33 L 33,49 L 43,41 Z M 97,33 L 85,41 L 96,49 Z"/>
  <Rectangle Canvas.Left="43" Canvas.Top="58" Width="7" Height="15" RadiusX="3.5" RadiusY="3.5" Fill="#684333"/>
  <Rectangle Canvas.Left="79" Canvas.Top="58" Width="7" Height="15" RadiusX="3.5" RadiusY="3.5" Fill="#684333"/>
  <Path Stroke="#684333" StrokeThickness="4" StrokeStartLineCap="Round" StrokeEndLineCap="Round" Data="M 55,76 Q 59,83 64,77 Q 69,83 74,76"/>
  <Ellipse Canvas.Left="32" Canvas.Top="75" Width="13" Height="8" Fill="#EDA08E"/>
  <Ellipse Canvas.Left="84" Canvas.Top="75" Width="13" Height="8" Fill="#EDA08E"/>
 </Canvas>
</Viewbox>
'@
$frames = foreach ($size in @(16,32,48,64,128,256)) {
    $visual = [Windows.Markup.XamlReader]::Parse($markup)
    $visual.Measure([Windows.Size]::new($size,$size))
    $visual.Arrange([Windows.Rect]::new(0,0,$size,$size))
    $visual.UpdateLayout()
    $bitmap = [Windows.Media.Imaging.RenderTargetBitmap]::new($size,$size,96,96,[Windows.Media.PixelFormats]::Pbgra32)
    $bitmap.Render($visual)
    $encoder = [Windows.Media.Imaging.PngBitmapEncoder]::new()
    $encoder.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($bitmap))
    $buffer = [IO.MemoryStream]::new()
    try { $encoder.Save($buffer); [PSCustomObject]@{Size=$size;Bytes=$buffer.ToArray()} } finally { $buffer.Dispose() }
}
$stream = [IO.File]::Create($OutputPath)
$writer = [IO.BinaryWriter]::new($stream)
try {
    $writer.Write([uint16]0);$writer.Write([uint16]1);$writer.Write([uint16]$frames.Count)
    $offset = 6 + 16 * $frames.Count
    foreach ($frame in $frames) {
        $dimension = if ($frame.Size -eq 256) { 0 } else { $frame.Size }
        $writer.Write([byte]$dimension);$writer.Write([byte]$dimension)
        $writer.Write([byte]0);$writer.Write([byte]0);$writer.Write([uint16]1);$writer.Write([uint16]32)
        $writer.Write([uint32]$frame.Bytes.Length);$writer.Write([uint32]$offset)
        $offset += $frame.Bytes.Length
    }
    foreach ($frame in $frames) { $writer.Write([byte[]]$frame.Bytes) }
} finally { $writer.Dispose() }
Write-Output "Icon: $OutputPath"
