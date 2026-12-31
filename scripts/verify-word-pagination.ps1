param([Parameter(Mandatory)][string]$Source,[Parameter(Mandatory)][string]$Destination)
$ErrorActionPreference='Stop'
$inputPath=(Resolve-Path -LiteralPath $Source).Path
$outputPath=$ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Destination)
if($inputPath -notmatch '\.docx$' -or $outputPath -notmatch '\.docx$'){throw 'Expected DOCX files'}
function Update-PageReferences($document){
 $document.Repaginate()
 $changes=0
 foreach($toc in @($document.TablesOfContents)+@($document.TablesOfFigures)){
  if(!$toc){continue}
  $before=$toc.Range.Text
  $toc.UpdatePageNumbers()
  if($before -cne $toc.Range.Text){$changes++}
 }
 return $changes
}
$word=New-Object -ComObject Word.Application
$previous=$word.Options.UpdateLinksAtOpen
try{
 $word.Visible=$false
 $word.DisplayAlerts=0
 $word.AutomationSecurity=3
 $word.Options.UpdateLinksAtOpen=$false
 [IO.File]::Copy($inputPath,$outputPath,$false)
 $doc=$word.Documents.Open($outputPath,$false,$false,$false)
 if($doc.ReadOnly){throw 'Copy is read only'}
 for($pass=1;$pass -le 5;$pass++){
  $changed=Update-PageReferences $doc
  if(!$changed){break}
  $doc.Save()
 }
 if($changed){throw 'Unstable pagination'}
 $doc.Close(0)
 $doc=$word.Documents.Open($outputPath,$false,$true,$false)
 if((Update-PageReferences $doc) -ne 0){throw 'Page references changed after reopen'}
 [pscustomobject]@{Pages=$doc.ComputeStatistics(2);Contents=$doc.TablesOfContents.Count;Lists=$doc.TablesOfFigures.Count;Passes=$pass;Stable=$true}
 $doc.Close(0)
}finally{
 try{$word.Options.UpdateLinksAtOpen=$previous}finally{$word.Quit(0)}
}
