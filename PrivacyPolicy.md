# BoxUtils Privacy Policy

**English** · [日本語](PrivacyPolicy.ja.md)

This policy describes the information BoxUtils obtains, how it uses that information, and where it is stored.

## 1. Box API credentials

BoxUtils stores the Box API client ID and secret you enter, along with authentication tokens, in your Chrome profile on this device. It excludes them from Chrome Sync and settings exports.

BoxUtils sends credentials to Box to authorize access to your files or disconnect your account. For file comparisons, it passes the access token and URL needed to retrieve the selected files to BoxUtilsHelper on your device.

## 2. Box files and metadata

BoxUtils uses the Box API to obtain item identifiers and metadata such as modification times. It keeps a persistent cache of badge information in extension storage.

### Paths, lists and navigation

- **Copy formats.** Depending on the format, BoxUtils retrieves names, sizes, creation and modification dates, creator and editor display names and version information. It writes the selected fields to the clipboard.
- **Folder tree.** The panel processes the current path and listings of expanded folders in memory. To separate favorites by account, it retrieves your Box user ID and stores favorite folder IDs and names under that user ID in your local Chrome profile. You can remove favorites from the tree’s context menu.
- **Folder lists.** BoxUtils retrieves folder information and listings down to the depth you select. It prepares the rows in memory in a dedicated tab and does not save them in extension storage.
- **Markdown links.** BoxUtils temporarily stores the reference file ID, name and Box origin in Chrome session storage and displays the name in the context menu. Clearing the reference, disconnecting Box or restarting the browser clears this selection. When copying, it retrieves names and folder paths for the reference and target from Box and writes the relative path or Markdown to the clipboard.

### Box Note and Markdown conversion

BoxUtils retrieves the source and destination information from Box. To convert links it may retrieve folder listings and target paths before you confirm creation. When you request relative paths for inserted images, BoxUtils sends file IDs or existing shared links from the note to Box to check file information and access. It does not create shared links or change sharing settings.

When you confirm creation, BoxUtils sends the converted text, name and destination folder ID to Box to create a new note. If the name is taken, it retrieves the folder listing to suggest another name.

For ZIP export, BoxUtils checks the version and download permission with Box and matches image identifiers to displayed images locally. It converts displayed images or images you supply to PNG on your device and downloads them with the Markdown.

If the browser blocks reading a displayed image, ZIP export retries the same image URL, which may contain a signature. The browser may send Box cookies for a URL on the note page’s origin when both the note and image identifiers match. Retries to other supported Box hosts omit cookies. Neither method adds a Box API authorization header or follows redirects.

Markdown export is processed locally. The result goes to the clipboard or download location you choose. BoxUtils does not save the conversion text in extension storage.

### Markdown viewing

- Clicking a Markdown filename in a Box folder with the default settings, or choosing read-only viewing from the context menu, retrieves file information and source text from Box. The viewer displays the file in an extension tab. The tab URL includes the Box origin and file ID, and its title includes the filename. BoxUtils does not save the source in extension storage or send it to an external conversion service.
- When you reload using the viewer’s controls, it temporarily records the heading identifier, scroll position and display mode in that tab’s history state and removes them on restoration.
- With automatic update checks enabled by default, the viewer checks the version ID every 60 seconds while visible. It does not request the body or editor information for this check. You can turn it off in Markdown settings.
- Relative references use parent folder information and listings from Box. When image display is enabled, BoxUtils also retrieves referenced images for display in the browser. It does not save these listings or images in extension storage. You can disable images and links separately in Markdown settings.

### Windows paths

When you open a Windows path in Box or copy its Box URL, BoxUtils matches the clipboard path locally against item names returned by Box. It requests listings by folder ID, then opens the item or writes its URL to the clipboard. This feature does not save the path or listings in extension storage.

BoxUtils uses creator and editor display names and the Box user ID for the functions above. It does not send them to the developer or use them for advertising or marketing.

## 3. Content badges

BoxUtils retrieves parts of files, match positions, file URLs and version numbers to display badges. It caches results, URLs, version numbers, matching rules and display information locally. It does not save the files or byte sequences used for matching in extension storage. The badge feature uses the retrieved content only within the extension and does not share it externally.

## 4. Desktop integration

BoxUtils temporarily keeps the comparison source URL, ID, name, parent path and comparison direction in Chrome session storage. It displays the source name in the context menu. Clearing the source, disconnecting Box or restarting the browser clears this selection.

BoxUtilsHelper reports its version, possible Box Drive locations and comparison tools. It receives paths to open and commands to run for comparisons. Diagnostics check installed programs and cache usage. Checking an executable passes the command being edited to the local helper. Paths and commands are excluded from the diagnostic report you can copy.

The helper downloads comparison files to the BoxUtilsHelper directory in your user cache. Disconnecting the extension does not remove them. Automatic cleanup is off by default. The retention interval is stored locally.

Depending on preprocessing, the comparisons subdirectory can also contain extracted text, images, per-sheet TSV files and HTML reports with filenames and changed cell values or formulas. Image conversion uses local LibreOffice and Windows PowerShell and removes the temporary PDF after processing.

## 5. Settings and clipboard

Copy formats, conversion rules, badge settings, comparison commands and display preferences use Chrome sync storage and may sync across devices if enabled. Box Drive roots are local to each device. Upgrading from older versions moves API credentials from sync storage to the device and removes the synced entries.

Clipboard path operations read the path and apply your configured conversions. Copying paths and lists writes text or HTML according to the selected format.

This policy may change. Please review the latest version periodically.
