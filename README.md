# BoxUtils

**English** · [日本語](README.ja.md)

Browse Box folders, copy paths and links, read Markdown, convert Box Notes and compare files. On Windows, open the same items in File Explorer or your desktop applications.

**[Add to Chrome](https://chromewebstore.google.com/detail/boxutils/gagpkhipmdbjnflmcfjjchoielldogmm)** · [Windows helper](https://github.com/sattoke/BoxUtilsHelper) · [Privacy policy](https://github.com/sattoke/BoxUtils/blob/master/PrivacyPolicy.md) · [Change log in Japanese](https://github.com/sattoke/BoxUtils/blob/master/CHANGELOG.md)

This guide covers the current source tree. The store version may differ.

<a id="guide-top" name="guide-top"></a>

## Contents

1. [Getting started](#guide-start)
2. [Setup](#guide-setup)
3. [Copy paths and lists](#guide-copy)
4. [Browse the folder tree](#folder-tree)
5. [Read and use Markdown](#guide-reader)
6. [Convert Box Notes and Markdown](#note-convert)
7. [Windows and Box Drive](#guide-drive)
8. [Compare files](#guide-compare)
9. [Customize Box](#guide-web)
10. [Account and settings](#guide-settings)
11. [Development](#guide-dev)

<a id="guide-start" name="guide-start"></a>

## 1. Getting started

[1.1 What you need](#guide-requirements) · [1.2 Upgrading from 0.10.0](#guide-upgrade)

To paste a clickable Box Drive path into an email, [connect to Box](#guide-api), open the file or folder in Box, click the blue BoxUtils folder in Chrome, then choose **Web link with Windows path**. Paste into an app that accepts rich text. Clicking the path opens the Box page. Copying a path or URL does not create a shared link, grant access or change permissions.

![File actions, copy formats and clipboard controls in the popup](docs/en/popup.png)

<a id="guide-popup" name="guide-popup"></a>

Screenshots use sample files and simulated Box responses. Use the values from your own Setup page when registering an app.

<a id="guide-requirements" name="guide-requirements"></a>

### 1.1 What you need

| Task | Requirements |
| --- | --- |
| Copy the current Box URL | No additional sign-in |
| Copy names, paths or lists, browse folders | Box API connection |
| Read Markdown, display relative images, convert files or inspect bytes for badges | Box API connection and download permission |
| Create a Box Note | Box API connection and write access to the folder |
| Find a Box page from a Windows path | Box API connection and a known Box Drive root |
| Open a local clipboard path | BoxUtilsHelper for Windows and an accessible path |
| Open the current Box item locally | Box API connection, Box Drive and BoxUtilsHelper |
| Compare files | Box API connection, download permission, a compatible helper and any tools required by the selected mode |

<a id="guide-upgrade" name="guide-upgrade"></a>

### 1.2 Upgrading from 0.10.0

Reload open Box tabs. Keep your existing copy formats and connection. Clicking a Markdown filename now opens a read-only tab by default. Choose **Edit in Box** to edit or change the default under **Options → Markdown**.

The side panel permission enables the folder tree and outline. Alt+Shift+M opens the panel and Alt+Shift+H toggles preview controls. Reassign Alt+Shift+F and Alt+Shift+V at `chrome://extensions/shortcuts` if needed. If upgrading from 0.9.0 or earlier, also see the [change log](https://github.com/sattoke/BoxUtils/blob/master/CHANGELOG.md#0100).

[↑ Contents](#guide-top)

<a id="guide-setup" name="guide-setup"></a>

## 2. Setup

[2.1 Connect to Box](#guide-api) · [2.2 Connect to Windows](#setup-helper) · [2.3 Run diagnostics](#setup-check) · [2.4 Troubleshoot an operation](#setup-errors)

Open **Options** in the upper right of the popup. Choose your goal to see the relevant steps. Most features use the Box API. Desktop integration is optional.

![Setup goals and separate connection indicators for Box and Windows](docs/en/setup-start.png)

<a id="guide-api" name="guide-api"></a>

### 2.1 Connect to Box

1. In **Setup**, expand the Box app registration instructions. Open the [Box Developer Console](https://app.box.com/developers/console). Choose an existing user authentication app or create an OAuth 2.0 user app and enter its name and purpose. Your organization may require approval.
2. In **Configuration**, paste the complete redirect URI from Setup, including the trailing slash. Register each extension ID you use. Copy the extension origin into CORS Domains as well.
3. Under Application Scopes, allow reading files and folders. For downloads, including Markdown, images, note conversion, badges and comparisons, enable the [read and write scope](https://developer.box.com/guides/api-calls/permissions-and-errors/scopes). Your own access to each item still applies.
4. **Save changes in Box.** Copy the Client ID and Client Secret into Setup, save the credentials and test the connection. Approve access in Box.
5. If you see `redirect_uri_mismatch`, verify the app, URI and saved configuration. Reauthorize after changing scopes. See [Box OAuth setup](https://developer.box.com/guides/authentication/oauth2/oauth2-setup).

![Copy the redirect URI and origin to Box, save the scopes, then copy credentials back](docs/en/box-setup.svg)

![Redirect URI, CORS origin and credentials in Setup](docs/en/setup.png)

<a id="setup-helper" name="setup-helper"></a>

### 2.2 Connect to Windows

Install [BoxUtilsHelper](https://github.com/sattoke/BoxUtilsHelper/releases) on Windows. The installer defaults to the Chrome Web Store extension ID. For an unpacked build, use the developer option and match the ID in Setup. Check the connection in Setup. With Helper 0.5.0 or later, review detected paths and tools. Install Box Drive to open Box items locally.

Check that the extension ID matches on both sides before troubleshooting local commands. Review any detected Box Drive or comparison tool path before applying and saving it.

![Helper version, extension ID and detected Windows tools](docs/en/helper.png)

<a id="setup-check" name="setup-check"></a>

### 2.3 Run diagnostics

Expand diagnostics in Setup and run the checks. Review the Box API and helper status separately. Copy the report if you need support. It omits credentials, paths and filenames. Check what you are sending before sharing it.

Hover over API or Helper in the popup for the most recent check and its time. Results are shown for 15 minutes. Select an indicator to open its settings. A detected folder alone does not confirm that Box Drive has finished syncing.

![Diagnostics with the helper connected and Box credentials not set](docs/en/diagnostics.png)

<a id="setup-errors" name="setup-errors"></a>

### 2.4 Troubleshoot an operation

Check the progress and error in the popup. Reconnect after a token failure, confirm permissions on the item and check the helper when a desktop operation fails. Reload existing Box tabs after updating the extension. Do not repeatedly authorize an app when the account lacks download permission.

Expand the operation history to see which step failed. For a path outside Box Drive, check the [root and conversion rules](#drive-web) before trying again.

![Failed lookup and link to the relevant settings](docs/en/progress.png)

[↑ Contents](#guide-top)

<a id="guide-copy" name="guide-copy"></a>

## 3. Copy paths and lists

[3.1 Choose a copy format](#copy-format) · [3.2 List a folder](#copy-list) · [3.3 Copy a selection](#copy-batch) · [3.4 Paste a table into Excel](#copy-excel) · [3.5 Copy version history](#copy-history) · [3.6 Customize buttons](#guide-preset) · [3.7 File and folder variables](#copy-vars)

<a id="copy-format" name="copy-format"></a>

### 3.1 Choose a copy format

Use the popup or a BoxUtils context menu. Choose a simple URL for the Box page, Box Drive for a Windows path, both for separate lines, Markdown for a document link or a web link labeled with the Windows path. A plain-text destination gets the path for the last option. Alt+Shift+Y copies the default format.

For example, if the file is `Quote.xlsx` and its Box URL is `https://app.box.com/file/123`, the Windows format can produce `%USERPROFILE%\Box\Sales\Quote.xlsx`. The Markdown format wraps the path in square brackets followed by the URL in parentheses. A recipient still needs permission to open the file.

<a id="copy-list" name="copy-list"></a>

### 3.2 List a folder

Open a folder and choose **Copy folder contents as a list**. Check the folder and ID in the new tab. Include files, folders or both. To include subfolders, select a depth. Depth 1 means direct children, depth 2 also includes their children. Choose the format and copy.

No scrolling or manual selection is needed. Children follow their parent. The list excludes the starting folder and web links, and does not follow on-screen filters or sorting. The built-in Excel list includes the parent path and item type. Cancellation or failure leaves the clipboard unchanged. If the tab lost focus, return and copy again.

The built-in Excel format works without creating a preset. Its first three columns show the parent path, type and name. Starting in `Sales`, a file in the Quotes subfolder has parent path `Sales\Quotes`. In a custom template, `${parent_name}` still returns only `Quotes`. Watch the folder and item counts while the list is being built.

![Folder list with a depth limit and Excel format](docs/en/folder-list.png)

<a id="copy-batch" name="copy-batch"></a>

### 3.3 Copy a selection

Select items using Box’s own controls. Check the count in the batch bar because rows not loaded by Box may be missing. Select a format and separate items with newlines or tabs. Items follow list order. Changing the selection or encountering a retrieval error stops the copy. Row action visibility is controlled under Appearance & Web.

Select at least two items to reveal the bar at the bottom of the folder. Newlines put one item on each line. Tabs put values side by side in a spreadsheet.

![Two selected rows and the batch copy bar](docs/en/box-batch-copy.png)

<a id="copy-excel" name="copy-excel"></a>

### 3.4 Paste a table into Excel

Choose an Excel list format and paste into the top-left cell of the destination range. Customize columns by separating variables with literal `\t` in the text template. For example, use bytes to sum sizes.

~~~text
${file_name}\t${file_size_bytes}\t${modified_at}\t${url_simple}
~~~

Check the output for personal information such as editor names before sending a list to others.

To create the preset, open Path Copy, add **Excel item list**, and save. Use the batch bar for multiple rows or a popup button for one item. Search and replace runs per cell. Embedded tabs and line breaks become spaces. A leading apostrophe protects values that might otherwise be interpreted as formulas.

![Preview with separate columns for name, size, modification time, editor and URL](docs/en/excel.png)

<a id="copy-history" name="copy-history"></a>

### 3.5 Copy version history

Open a file and choose **Copy version history**. Paste the current and accessible previous versions into a spreadsheet to see status, version ID, name, byte size, time and editor.

Columns are tab-separated. Timestamps retain the API time zone. The version ID differs from the V1 and V2 labels in Box. Comments are omitted.

![Copy version history in the file popup](docs/en/version-list.png)

<a id="guide-preset" name="guide-preset"></a>

### 3.6 Customize buttons

In **Options → Path Copy**, add a preset or expand an existing entry. Set the label, choose an icon or no icon, and edit plain text and optional HTML. Preview the output. Set visibility, width and the default format. Use the drag handle or arrows to reorder. Save at the bottom. Buttons appear in two columns in the popup.

- Duplicate a similar preset to start. Insert variables and check the sample output. Leave HTML empty for plain text only.
- Hide a popup button without deleting its format. The context menu follows the popup by default, or you can explicitly include or exclude a button.
- The outlined button is the default. Hiding it makes the first visible button the default. Hiding every button disables the copy shortcut.
- Automatic width fills the row when a button is alone. Choose one or two columns to fix its width.
- The selected icon appears in the editor heading and travels with exported settings. Older formats get icons automatically only when they match a built-in format.
- Undo an accidental deletion before saving.

![Web link with Windows path, visibility, icon and preview](docs/en/editor.png)

<a id="copy-vars" name="copy-vars"></a>

### 3.7 File and folder variables

Use these placeholders in text, HTML and table formats. Missing values are blank.

| Placeholder | Result |
| --- | --- |
| `${file_name}`, `${url_simple}` | Item name and Box page URL |
| `${file_id}`, `${item_type}` | ID and type. Notes count as files |
| `${file_size}`, `${file_size_bytes}` | Formatted size and bytes |
| `${file_ext}`, `${file_stem}` | Extension and name without the last extension |
| `${parent_name}` | Parent folder name |
| `${created_at}`, `${modified_at}` | Local times in YYYY/MM/DD HH:mm format |
| `${created_by}`, `${modified_by}` | Creator and last editor display names |
| `${version}` | Current version such as V3, blank for folders |

[↑ Contents](#guide-top)

<a id="folder-tree" name="folder-tree"></a>

## 4. Browse the folder tree

[4.1 Open the side panel](#tree-open) · [4.2 Navigate and copy](#tree-move) · [4.3 Set a root or favorite](#tree-favorites)

<a id="tree-open" name="tree-open"></a>

### 4.1 Open the side panel

Connect to Box and press Alt+Shift+M or open the side panel from the popup. Choose **Folders** if you see a Markdown outline. The tree follows the active page and highlights the parent when you open a file. Your manual choice of view lasts until the panel closes.

![Folder tree alongside a Markdown document](docs/en/folder-tree.png)

<a id="tree-move" name="tree-move"></a>

### 4.2 Navigate and copy

Expand a folder with its triangle. Click the name to navigate, or Ctrl+click or middle-click to open a tab. Use Up and Down to move, Right and Left to expand or collapse, Home and End to jump, and Enter to open. Right-click to copy a path, list contents or open in Box Drive.

<a id="tree-favorites" name="tree-favorites"></a>

### 4.3 Set a root or favorite

Right-click a project folder to make it the root. Use the current-location control to return to the full tree or refresh to reload changes. Add or remove favorites from the context menu. Favorites belong to your Box account on this device.

[↑ Contents](#guide-top)

<a id="guide-reader" name="guide-reader"></a>

## 5. Read and use Markdown

[5.1 Switch between viewing and editing](#md-viewer) · [5.2 Syntax and examples](#md-syntax) · [5.3 Find, copy and print](#md-tools) · [5.4 Outline and headings](#md-outline) · [5.5 Relative images and links](#guide-links) · [5.6 Check for broken links](#md-check) · [5.7 Create relative links](#md-link-copy) · [5.8 Detect new versions](#md-update) · [5.9 Viewer settings and limits](#md-limits)

Open a saved document without starting the Box editor or taking an editing lock. This works without the Windows helper.

![Read-only viewer showing an alert, a review flowchart, math and highlighted code](docs/en/markdown-rendering.png)

<a id="md-viewer" name="md-viewer"></a>

### 5.1 Switch between viewing and editing

Connect to Box and click an .md filename in a Box folder. The viewer opens the saved version in a separate tab. Select **Edit in Box** to edit. To restore Box’s default behavior, turn off read-only opening in Markdown options. You can still right-click the file and choose read-only viewing. Search results and direct URLs can open differently.

![Markdown opening, version checks, images and links](docs/en/markdown-options.png)

<a id="md-syntax" name="md-syntax"></a>

### 5.2 Syntax and examples

**GitHub alerts.** Start a block quote with a marker such as `[!TIP]`. Each type has a label and a distinct appearance.

~~~markdown
> [!NOTE]
> Record the review outcome.

> [!TIP]
> Copy code using the button at the top right.

> [!IMPORTANT]
> Obtain **approval** before publishing.

> [!WARNING]
> Review the document again after making changes.

> [!CAUTION]
> Do not include confidential information.
~~~

![Note, Tip, Important, Warning and Caution alerts](docs/en/markdown-alerts.png)

**Footnotes.** Match the reference and definition labels. Follow the number to the note and use the return link to resume reading.

~~~markdown
See the review notes.[^review]

[^review]: Record the reviewer and the review date.
~~~

![Numbered footnote with a link back to the text](docs/en/markdown-footnotes.png)

**Math.** Use `$t_i$` for inline expressions and put `$$` on separate lines for a display equation. Use `\left(` and `\right)` for scalable parentheses and `\$` for a literal dollar sign. For review times of 20, 35, 25 and 40 minutes, the mean is 30 minutes. The sample standard deviation is about 9.1 minutes.

~~~markdown
$$
s = \sqrt{\frac{1}{n-1} \sum_{i=1}^{n} \left(t_i - \bar{t}\right)^2} = \sqrt{\frac{100+25+25+100}{4-1}} \approx 9.1
$$
~~~

![Sample standard deviation calculated from four observations](docs/common/markdown-equation.png)

**Code and diagrams.** Give fenced code a language such as `js`, `python` or `json` for highlighting. Use `mermaid` for a diagram. Rendering runs locally. Select a diagram to enlarge it.

The review flow uses a `style` directive to highlight the publication step.

~~~markdown
```mermaid
flowchart LR
  A[Draft] --> B{Review}
  B -->|Approved| C[Publish]
  B -->|Revise| A
  style C fill:#dcfce7,stroke:#16803c,color:#14532d
```
~~~

[See the flowchart in the viewer](#guide-reader)

**Pie chart**

~~~markdown
```mermaid
pie
  "Complete" : 7
  "In progress" : 3
```
~~~

![Seven completed items and three in progress](docs/en/markdown-pie.png)

**Gantt chart**

~~~markdown
```mermaid
gantt
  dateFormat YYYY-MM-DD
  axisFormat %m/%d
  tickInterval 1day
  section Publication
  Draft :a1, 2026-12-01, 3d
  Review :after a1, 2d
```
~~~

![Three days of drafting from December 1 followed by two days of review](docs/en/markdown-gantt.png)

<a id="md-tools" name="md-tools"></a>

### 5.3 Find, copy and print

Open **Find in document** and press Enter or Shift+Enter to cycle through matches. Esc closes the search. Up to 5,000 matches are highlighted. Use the code block copy button for a snippet or Print / PDF for a formatted copy.

Use the viewer’s Copy menu for the original Box URL or a configured path. The extension tab address is local to your browser. Alt+Shift+Y and Alt+Shift+O also target the original file.

Switch to **Source** to find text inside Mermaid definitions or math notation.

![Search highlighting the word review](docs/en/markdown-search.png)

![Print layout for the review guide](docs/en/markdown-print.png)

![Copying a link to the original Box file from the viewer](docs/en/markdown-reader-copy.png)

<a id="md-outline" name="md-outline"></a>

### 5.4 Outline and headings

Open the Markdown outline in the viewer or from the popup in Box Preview or Split view. Search for a heading and select it to jump. Links such as `[Overview](#overview)` and `[Design](./design.md#architecture)` can also target headings.

Keep the outline visible with Alt+Shift+M. Chrome 116 and later support opening the panel and Chrome 142 and later support closing it with the shortcut. Down moves from search into the list. Use Up and Down to navigate, Left and Right to fold or expand, and Enter to jump. The outline is hidden in source view.

For duplicate headings such as “Design API”, use `#design-api` for the first occurrence and `#design-api-1` for the second. Non-Latin characters are supported, for example `[Details](./design.md#日本語-api)`.

![Nested headings and outline search](docs/en/markdown-outline.png)

![Markdown actions available in the Box preview](docs/en/markdown-popup.png)

![Side panel with the current heading selected](docs/en/markdown-panel.png)

<a id="guide-links" name="guide-links"></a>

### 5.5 Relative images and links

Paths start at the Markdown file’s parent folder in Box. This also works in the Box editor’s Preview and Split views.

~~~markdown
![Architecture](./images/architecture.png)
[Design](./docs/design.md#architecture)
[Documents](./docs/)
[Parent folder notes](../notes.md)
~~~

Enable images and links separately in Markdown settings. Paths use real folder entries and respect access permissions. No public shared link is required. Display corrections leave the source and sharing settings unchanged. Without BoxUtils, Box’s usual limitations apply. Shared-link pages, historic previews and the old renderer are outside the supported editor views.

Click an image to enlarge, maximize or zoom with the slider or wheel. A linked image opens its destination. Right-click a corrected link for BoxUtils actions.

![Relative image and a link to the design notes](docs/en/markdown-relative.png)

**In the Box editor**, the preview must expose an unambiguous relative image path. PNG, JPEG, GIF and WebP images up to 5 MiB each are supported. SVG, raw HTML image tags, query strings and paths starting with `/` are excluded. Ordinary images, reference-style images and linked images have been checked in Preview and Split. Editing refreshes the preview while autosave preserves the relative source. If a target moves, reload the page. See the [editor test procedure](https://github.com/sattoke/BoxUtils/blob/master/dev/markdown/README.md).

Open a resolved link normally, with Ctrl+click or with the middle button. The copied Box URL includes the fragment. Heading navigation in the Box editor depends on Box. Right-click the **Destination** URL inside the BoxUtils menu for Chrome actions on the resolved URL. Shift+right-click the original link to let Box or Chrome handle it. External URLs, same-page anchors and unresolved links keep their usual menus.

![Relative path and destination URL in the BoxUtils link menu](docs/en/markdown-menu.png)

**Zoom.** Maximize fits the image to the browser viewport. Restore returns to the smaller dialog. Choose Fit, 100% or 200%, adjust the slider, or zoom around the pointer with the wheel. Press Esc to close.

![Image viewer with zoom controls and maximize](docs/en/markdown-zoom.png)

<a id="md-check" name="md-check"></a>

### 5.6 Check for broken links

In the viewer choose the link checker. In the Box editor open Preview or Split and run the Markdown link check from the popup. Select a result to locate it in the document. Repeated references are grouped. A permission or network failure does not prove the target is missing. The viewer checks enabled reference types in rendered mode.

![Link checker showing items that need attention first](docs/en/markdown-link-check.png)

<a id="md-link-copy" name="md-link-copy"></a>

### 5.7 Create relative links

Right-click the destination Markdown file in Box and set it as the reference. Navigate to the target image, file or folder and use the BoxUtils context menu to copy Markdown or the relative path. Paste into the reference document. One reference is shared across tabs in the same Chrome profile. Clear it when finished.

For example, set `Project/docs/design.md` as the base and right-click `Project/images/Figure 1.png`. Paste the result into Code or the source pane of Split.

| Action | Clipboard text |
| --- | --- |
| Copy Markdown image | `![Figure 1.png](../images/Figure%201.png)` |
| Copy Markdown link | `[Figure 1.png](../images/Figure%201.png)` |
| Copy relative path | `../images/Figure%201.png` |

![Image, link and path actions with a Markdown base selected](docs/en/markdown-base.png)

Both items must be on the same Box domain. Each copy checks the current folder hierarchy. Copy again after moving an item. Choosing another base replaces the old one. Disconnecting or restarting Chrome clears it. The ordinary Markdown popup preset continues to use a Box URL.

<a id="md-update" name="md-update"></a>

### 5.8 Detect new versions

The viewer checks the document version every 60 seconds while visible. When a change is detected, it offers to reload without replacing the text you are reading. Reloading tries to return to the same heading. Failed checks retry after five minutes. Unsaved edits and changes to referenced images alone are not detected.

Returning to a tab triggers an overdue check. If the heading has disappeared or you are reading the source, the viewer uses the prior scroll position. Use Reload when no version ID is available. To stop automatic checks, turn off version checks in Markdown options and save.

![New version notice and Load latest version button](docs/en/markdown-update.png)

<a id="md-limits" name="md-limits"></a>

### 5.9 Viewer settings and limits

Use Markdown options to control opening, version checks and relative references. The viewer supports downloadable UTF-8 .md files up to 2 MiB. External images are not fetched automatically. Raw HTML is shown as text. Links to other relative Markdown files stay in the viewer.

Rendering uses [Marked](src/vendor/marked.LICENSE), [Mermaid, highlight.js and Temml](src/vendor/reader-worker.LICENSE) and [STIX Two Math](src/vendor/stix-two-math.LICENSE).

[↑ Contents](#guide-top)

<a id="note-convert" name="note-convert"></a>

## 6. Convert Box Notes and Markdown

[6.1 Create a Box Note](#note-create) · [6.2 Export Markdown](#note-export) · [6.3 Preserve links and images](#note-links) · [6.4 Save an image ZIP](#note-zip) · [6.5 Conversion limits](#note-limits)

Open **Box Note ⇄ Markdown** from the popup. Review the preview and any warnings. Conversion leaves the source unchanged.

<a id="note-create" name="note-create"></a>

### 6.1 Create a Box Note

Open a Markdown file in Box and review the destination, name and content. Alternatively, open a folder and paste Markdown. Confirm creation to create a new note in that folder. Write permission is required. If a name is taken, review the suggested numbered name and confirm again. Existing files are not overwritten.

![Preview the destination, filename and Markdown before creating a Box Note](docs/en/note-create.png)

<a id="note-export" name="note-export"></a>

### 6.2 Export Markdown

Open an existing note in Box. Review the conversion, then copy or download the .md file locally. This action does not save it to Box. For [ZIP export](#note-zip), start before editing the preview.

![Preview Markdown and save an image ZIP or a standalone Markdown file](docs/en/note-export.png)

<a id="note-links" name="note-links"></a>

### 6.3 Preserve links and images

By default, creation resolves inline relative links from the destination folder and sends ordinary Box URLs in the converted text. Check the resolved and unresolved counts before confirming. It does not create shared links. Up to 100 distinct destinations are checked. Code and reference-style links are excluded.

A relative image can be kept as a clickable link labeled with 🖼. When exporting, convert Box URLs to relative paths to restore marked image links for PNG, JPEG, GIF and WebP. Save the Markdown next to the original note to keep these references valid. A destination lost during earlier conversion cannot be recovered from the label alone.

If the option to resolve inserted images appears, use it before editing or converting URLs. BoxUtils checks up to 100 existing file IDs or shared links and restores paths for supported files that can be downloaded without the shared link. This does not copy the image files.

For example, `[Guide](./guide.md)` becomes a link to the corresponding Box file. A reference such as `![Diagram](./images/architecture.png)` can survive a round trip through the marked link. The resulting note opens the target on click. It does not embed a copy of the original image. Review any unresolved items before creating the note.

<a id="note-zip" name="note-zip"></a>

### 6.4 Save an image ZIP

Keep the original note open in the same window with images loaded. Before editing the preview, choose ZIP export if available. Extract the entire archive and keep README.md together with the images directory.

- The extension checks the note version and download permission. It matches directly inserted images to the displayed note. Ordinary links and shared-link images are excluded.
- Limits are 25 images, 12 million pixels and 8,192 pixels per side per image, about 12 MB per PNG and 48 MB total. Static PNG conversion can lose animation or quality.
- If the browser blocks reading a displayed image, BoxUtils retries its Box URL. Matching same-origin note images can use your Box session. Other supported hosts must permit requests without cookies. Redirects are not followed.
- If retrieval fails, provide the missing image by number using a file or Ctrl+V. Check the preview and retry. Local PNG, JPEG, GIF and WebP files up to 12 MB each stay on your device.

<a id="note-limits" name="note-limits"></a>

### 6.5 Conversion limits

Source files must be downloadable and at most 8 MiB. A new note can contain up to 1,048,576 input characters. Comments and version history are not transferred. Equations, diagrams, tables and images can change. Older notes may yield plain text only. Unknown formats may fail.

[↑ Contents](#guide-top)

<a id="guide-drive" name="guide-drive"></a>

## 7. Windows and Box Drive

[7.1 Open files and folders](#drive-open) · [7.2 Find the Box page for a Windows path](#drive-web) · [7.3 Choose web or desktop links](#drive-links)

<a id="drive-open" name="drive-open"></a>

### 7.1 Open files and folders

Install the Windows helper and check your Box Drive root. Open the current folder in File Explorer or the file in its associated app. The clipboard controls accept a path copied from another application. Check the target before opening it.

On a file page, Open folder opens its parent. On a folder page, either action opens that folder. For an old file server, set a conversion rule mapping a path such as `\\some-server\foo\bar` to `%USERPROFILE%\Box\foo\bar`.

<a id="drive-web" name="drive-web"></a>

### 7.2 Find the Box page for a Windows path

Copy a Windows path, then open it on Box Web or copy the corresponding URL from the popup. BoxUtils applies your conversion rules and matches names locally using folder listings from the Box root. Matching ignores case and stops on missing or ambiguous entries. Large folders may take longer.

![Clipboard buttons for opening local files or locating the item on Box](docs/en/clipboard.png)

For example, copy `"D:\Box\Sales\Quote.xlsx"` including or omitting the quotes. The root must match your configuration. To accept a path from another user, try the following rule.

- Search for `^C:\\Users\\example\\Box(?=\\|$)`.
- Replace with `%USERPROFILE%\Box`.

![Convert a colleague’s path to the current user’s Box root](docs/en/conversion.png)

<a id="drive-links" name="drive-links"></a>

### 7.3 Choose web or desktop links

For a web link, use `${boxdrive_win}` as the label and `${url_simple}` as the destination. For local use, set the absolute Windows root under Path Copy, for example `D:\Box`. Use `${boxdrive_win_absolute}` for text and `${boxdrive_win_file_url}` for a local link. Absolute paths can expose usernames and some applications block file links. Device-specific roots are excluded from sync and export.

Use one of these HTML templates in the preset editor.

~~~html
<a href="${url_simple}">${boxdrive_win}</a>
~~~

The first template opens the Box page. The second links to a local file and is intended for your own computer.

~~~html
<a href="${boxdrive_win_file_url}">${file_name}</a>
~~~

![Device-specific absolute Windows root set to D:\Box](docs/en/roots.png)

[↑ Contents](#guide-top)

<a id="guide-compare" name="guide-compare"></a>

## 8. Compare files

[8.1 Select files and tools](#diff-start) · [8.2 Compare without Microsoft Office](#diff-office) · [8.3 Compare Excel cells](#diff-excel) · [8.4 Diagnostics and cache](#diff-cache)

<a id="diff-start" name="diff-start"></a>

### 8.1 Select files and tools

Under **Options → Diff**, choose a command example or enter your comparison program and options. Quote executable paths containing spaces. The helper appends the two paths. Extension rules let you set preprocessing and an optional command. A blank command inherits the default. Leave preprocessing off to pass the originals to the tool.

- **Same folder.** Select two files and use the comparison action on the batch bar. List order determines left and right.
- **Different folders.** Set the first file as the comparison source from its context menu. Navigate to the other file and compare with the source. Reverse or clear the selection from the popup.
- **Versions.** Select two version numbers in the file history, then compare. The numbers indicate selection order.

![Select V3 first and V1 second in version history](docs/en/versions.png)

File comparisons use the latest versions at the time of the comparison. One source is retained per Chrome profile. Reuse it across folders and tabs, or clear it from the menu. Disconnecting Box or restarting Chrome also clears the source.

![Comparison source with controls to reverse, compare and clear](docs/en/compare-source.png)

**Extension rules.** Examples are available for WinMerge, Beyond Compare 5 and 4, and KDiff3. Adjust the executable path to match your installation. A WinMerge command might be

~~~text
"C:\Program Files\WinMerge\WinMergeU.exe" /e /maximize
~~~

A rule for `doc, docx` matches `A.DOC` and `B.docx` together. Comparing `A.doc` with `C.txt` uses the default instead. Version comparisons use the current filename. If neither a rule nor a default command applies, the tool will not start.

![Default tool and rules for PowerPoint and Word files](docs/en/diff-rules.png)

<a id="diff-office" name="diff-office"></a>

### 8.2 Compare without Microsoft Office

Update the helper and reload Box tabs. For a presentation, add a pptx rule and choose text extraction. Choose image conversion when layout matters. Image conversion uses LibreOffice and Windows PowerShell. A tool’s own Office plugin may have different dependencies. Empty, encrypted or damaged documents may fail preprocessing.

| Preprocessing | Input to the comparison tool |
| --- | --- |
| None (original) | Two original files, handled by the tool and its plugins |
| Text | Two UTF-8 files extracted by the helper |
| Images | Two folders of page images such as `page-0001.png` |
| Text + images | Two folders containing `content.txt` and page images |

Image modes need a tool that compares folders. Choose Text for a quick content check or Text + images to review layout as well.

![PowerPoint text extraction and Word text plus images](docs/en/office.png)

<a id="diff-excel" name="diff-excel"></a>

### 8.3 Compare Excel cells

For xlsx, select the cell difference report to see changes to values and formulas. Matching uses sheet names and cell addresses, so moving rows can produce many changes. For a grid comparison, choose per-sheet TSV and a folder comparison tool such as WinMerge. Open a sheet pair in table mode with a tab delimiter. Use originals to retain the comparison tool’s native handling.

Use a rule containing only `xlsx`. These modes require a compatible helper. They work without Excel or LibreOffice.

- **Cell report** opens a local browser report without a comparison command. Filter by sheet or change type and search for an address such as `B2`, a value or a formula.
- **Sheets (values)** compares saved values in their original row and column positions. This is the mode used for older per-sheet settings.
- **Sheets (formulas)** shows stored formulas where present and values elsewhere. An apostrophe prevents the formulas from executing.

![Excel cell report with source and target values](docs/en/excel-report.png)

Each TSV starts at A1 without added headers. Empty rows and columns inside the data are preserved. For [WinMerge table comparison](https://manual.winmerge.org/en/Compare_table.html), reopen the pair as a table with a tab delimiter if it opens as text.

Reordering sheets does not affect address matching. Renaming a sheet appears as a deletion and an addition. Formulas are not recalculated or expanded from shared formulas. Dates may appear as numbers. Use image conversion to check charts and formatting.

<a id="diff-cache" name="diff-cache"></a>

### 8.4 Diagnostics and cache

Use the Diff settings to detect tools, verify the command and test preprocessing. Review disk usage and close viewers before clearing the cache. Automatic cleanup is off initially. Disconnecting Box leaves comparison files on disk.

Command verification checks that the executable exists. Test arguments and plugins with a real comparison. The sample preprocessing tests run locally without accessing Box.

Originals and converted output are counted separately. Select 7, 30 or 90 days and apply the setting on this device to remove older files at the start of subsequent comparisons. Age uses the last modification time. The preference belongs to a Chrome profile, while the cache is shared by profiles under the same Windows user.

![Tool detection, preprocessing tests and comparison cache controls](docs/en/compare-health.png)

[↑ Contents](#guide-top)

<a id="guide-web" name="guide-web"></a>

## 9. Customize Box

[9.1 Context menus](#web-menu) · [9.2 Keyboard shortcuts](#web-keys) · [9.3 Row and breadcrumb buttons](#web-actions) · [9.4 Themes, timestamps and badges](#web-theme) · [9.5 Hide preview controls](#web-preview)

<a id="web-menu" name="web-menu"></a>

### 9.1 Context menus

Right-click a Box row for Box’s menu with BoxUtils actions. A second right-click on the menu can open Chrome’s menu. On empty space the current folder is used, and in a preview the current file is used. On a corrected Markdown link the BoxUtils menu offers actions for the resolved item. Follow the menu hint to access Chrome’s native commands.

![BoxUtils submenu for a file in a Box folder](docs/en/link-menu.png)

Use ordinary item links such as `/file/`, `/folder/` or `/notes/`. A shared link such as `/s/…` may not identify a supported item. Open folder targets the file’s parent or the selected folder. For Markdown, [choose which URL to act on](#guide-links).

<a id="web-keys" name="web-keys"></a>

### 9.2 Keyboard shortcuts

| Default on Windows | Action |
| --- | --- |
| Alt+Shift+Y | Copy in the default format |
| Alt+Shift+O | Open the current folder in Box Drive |
| Alt+Shift+M | Open the side panel or toggle it in Chrome 142 and later |
| Alt+Shift+H | Toggle bottom preview controls |

Assign shortcuts for opening the current file or a clipboard folder at `chrome://extensions/shortcuts`. Chrome manages these bindings separately from exported settings.

![Current Chrome shortcuts and the button for changing them](docs/en/keys.png)

<a id="web-actions" name="web-actions"></a>

### 9.3 Row and breadcrumb buttons

Hover over a row or a linked parent folder in the breadcrumb to open, copy or access more actions without navigating. With the link focused, press Alt+Down to reach the buttons and Esc to return. Control row and breadcrumb visibility separately in Appearance & Web.

![Quick actions on a file row](docs/en/box-row-actions.png)

Choose hover, always visible or hidden for row buttons. Open, default copy and more actions can be toggled separately. Breadcrumb actions appear on hover or keyboard focus even when rows are set to always visible. They require a folder link or ID from Box.

![Actions for the Sales folder in the breadcrumb](docs/en/box-breadcrumb.png)

<a id="web-theme" name="web-theme"></a>

### 9.4 Themes, timestamps and badges

Choose a theme, show seconds in modification times and color entries by elapsed time. Configure content badges with a byte range and a matching rule. Download permission is required. If you change Box scopes, save and reauthorize.

Choose light, dark or system colors. Detailed timestamps are off by default. The popup follows your saved theme.

![Appearance, row actions and timestamp settings](docs/en/appearance.png)

For a PDF badge, start at byte 0, read four bytes and look for `%PDF`. Specify the badge text and color. If upgrading from 0.4.0 or earlier, enable file and folder write access in the Developer Console, save the change and reauthorize once.

![Badge rule matching the PDF signature](docs/en/badge.png)

BoxUtils uses English for unsupported Chrome languages. Your custom button labels and formats are preserved.

<a id="web-preview" name="web-preview"></a>

### 9.5 Hide preview controls

During a PDF or presentation preview, use the popup or Alt+Shift+H to hide the bottom controls. Repeat to restore them. The change is temporary.

The command appears when Box exposes its common `.bp-ControlsLayer`. It hides the whole panel. Reloading the page or navigating to another file path restores the normal display.

![Hide bottom controls in the popup during a preview](docs/en/preview-controls.png)

[↑ Contents](#guide-top)

<a id="guide-settings" name="guide-settings"></a>

## 10. Account and settings

[10.1 Save changes](#settings-save) · [10.2 Move settings between devices](#settings-transfer) · [10.3 Remove tokens for debugging](#settings-debug)

<a id="settings-save" name="settings-save"></a>

### 10.1 Save changes

Open Options from the popup. A yellow dot marks each modified tab. Switching tabs keeps edits. Save at the bottom before closing. Chrome may warn you if you leave with unsaved changes.

![Unsaved changes marker and Save button](docs/en/unsaved.png)

<a id="settings-transfer" name="settings-transfer"></a>

### 10.2 Move settings between devices

Export options, review the file, then import it on the other device. Configure Box and absolute roots separately. Check comparison commands before using imported settings.

Credentials are local to each Chrome profile. Upgrades move older synced credentials to local storage. Current exports exclude credentials, but old exports may contain secrets. Do not distribute those files. If a token expires, sign in again. Disconnect removes local credentials. If revocation fails, review connected apps in Box.

Import only settings you trust. Comparison commands can launch local programs. You may need to reconnect on other devices after upgrading.

![Export and import settings](docs/en/transfer.png)

<a id="settings-debug" name="settings-debug"></a>

### 10.3 Remove tokens for debugging

The Debug tab can clear the local access or refresh token separately. Reauthorization may be required. Use Disconnect to remove the connection.

![Separate buttons for clearing access and refresh tokens](docs/en/debug.png)

[↑ Contents](#guide-top)

<a id="guide-dev" name="guide-dev"></a>

## 11. Development

[11.1 Versions and packaging](#dev-version) · [11.2 Load the extension](#dev-load) · [11.3 Run tests](#dev-test) · [11.4 Maintain icons](#dev-icons)

<a id="dev-version" name="dev-version"></a>

### 11.1 Versions and packaging

Edit VERSION only when changing release stages, for example 1.1.0-dev, 1.1.0-rc.1 and 1.1.0. Run `make manifest.json` and commit the generated manifest with the version. Chrome uses the numeric version for updates. Do not submit a candidate and a release with the same number to the same listing.

With Node.js, GNU Make, Pandoc and zip installed, run `make package`. Both HTML guides are generated from Markdown. Check migration with `node dev/check-upgrade.cjs` for v0.10.0 or add the argument `v0.9.0` for older credentials.

Edit `README.md` for English and `README.ja.md` for Japanese. Keep numbered sections and anchors aligned. Use the same filenames in `docs/en/` and `docs/ja/`. Put language-independent figures in `docs/common/`. Run `make README.html README.ja.html` before testing.

<a id="dev-load" name="dev-load"></a>

### 11.2 Load the extension

Clone [BoxUtils](https://github.com/sattoke/BoxUtils) or extract the source archive. Build the guides if you edited them. Enable Developer mode at `chrome://extensions/` and load the unpacked folder containing manifest.json. Register the matching extension ID for OAuth and the helper.

<a id="dev-test" name="dev-test"></a>

### 11.3 Run tests

Use Node.js 24 and npm at the repository root.

~~~sh
npm ci
npx playwright install chromium
npm test
npm run test:markdown
~~~

On Linux, install browser dependencies with `npx playwright install --with-deps chromium` if needed. Playwright uses temporary profiles and simulated Box data. Set BOXUTILS_TEST_ROOT to test an extracted build. Verify real authentication, clipboard behavior, Box Drive and desktop comparisons separately.

<a id="dev-icons" name="dev-icons"></a>

### 11.4 Maintain icons

Edit the SVG sources under icons and update dev/action-order.json, both locales and the developer gallery when adding an action. Run `npm run icons` to regenerate assets and `npm run check:icons` to check them. Keep published IDs stable. The gallery and source SVGs are excluded from the store package.

[↑ Contents](#guide-top)
