# Shows one notification of the operating system on Windows, for herdr-core sidebar. Takes the request as one
# argument, the JSON object (aumid, displayName, iconUri, title, body, launch) in base64 of UTF-8, registers the
# AppUserModelID under the user's registry if it is not there yet, shows the notification through WinRT, and writes
# one JSON line to the standard output: {"shown":true} or {"shown":false,"error":"..."}. Starts no window: whoever
# runs it does so hidden.
param(
	[Parameter(Mandatory = $true)][string]$Ask
)
$ErrorActionPreference = 'Stop'

function Answer($value) {
	$bytes = [System.Text.Encoding]::UTF8.GetBytes(($value | ConvertTo-Json -Compress) + "`n")
	$output = [Console]::OpenStandardOutput()
	$output.Write($bytes, 0, $bytes.Length)
	$output.Flush()
}

try {
	$request = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($Ask)) | ConvertFrom-Json
	if (-not $request.aumid) { throw 'the request names no AppUserModelID' }

	# 1. The identity Windows shows the notification under: a key in the user's registry, nothing else.
	$key = "HKCU:\Software\Classes\AppUserModelId\$($request.aumid)"
	New-Item -Path $key -Force | Out-Null
	Set-ItemProperty -Path $key -Name 'DisplayName' -Value ([string]$request.displayName) -Type String
	if ($request.iconUri) {
		Set-ItemProperty -Path $key -Name 'IconUri' -Value ([string]$request.iconUri) -Type String
	}

	# 2. The notification, built as a document so the text stays literal. The click opens the URI, which VS Code
	#    registered in the operating system; the system's own button closes it; it stays until the person does.
	[void][Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]
	[void][Windows.UI.Notifications.ToastNotification, Windows.UI.Notifications, ContentType = WindowsRuntime]
	[void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
	$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
	$xml.LoadXml('<toast activationType="protocol" scenario="reminder"><visual><binding template="ToastGeneric"/></visual><audio silent="true"/><actions><action activationType="system" arguments="dismiss" content=""/></actions></toast>')
	$xml.DocumentElement.SetAttribute('launch', [string]$request.launch)
	$binding = $xml.GetElementsByTagName('binding').Item(0)
	foreach ($text in @([string]$request.title, [string]$request.body)) {
		if (-not $text) { continue }
		$element = $xml.CreateElement('text')
		[void]$element.AppendChild($xml.CreateTextNode($text))
		[void]$binding.AppendChild($element)
	}

	# 3. Shown. The names are the metadata's; the C++ names (CreateToastNotification, CreateToastNotifierWithId) do
	#    not bind in Windows PowerShell.
	$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
	$notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier([string]$request.aumid)
	$notifier.Show($toast)
	Answer @{ shown = $true }
	exit 0
} catch {
	Answer @{ shown = $false; error = $_.Exception.Message }
	exit 1
}
