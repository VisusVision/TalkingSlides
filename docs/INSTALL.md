# Install TalkingSlides

## Choose a platform

| Platform | Available path | Prerequisites |
| --- | --- | --- |
| Windows x64 | Use the Windows GUI or CLI listed in the published Setup Assistant release. | Windows 11 recommended, Git, Docker Desktop running a Linux engine with Compose v2, sufficient disk space, and free local ports. |
| Linux x64 | Use the Linux portable archive published for the assistant. The release pipeline builds on Ubuntu. | Git, Docker Engine with Compose v2, and a desktop session for the GUI. |
| macOS | No verified macOS installer is available. | See the local development guide for the source layout and development dependencies. |

The published 0.2.0 assistant uses the public repository’s `main` branch by default. For development, explicitly select the developer checkout. [Published packages and checksums](https://github.com/VisusVision/TalkingSlides/releases/tag/setup-assistant-v0.2.0) · [Local development](LOCAL_DEVELOPMENT.md)

## Verify and open the package

Download the selected package and `SHA256SUMS.txt` from the same release. Compare the selected file's digest to the matching line before opening or extracting it.

```powershell
Get-FileHash .\TalkingSlides-Setup-0.2.0-windows-x64.exe -Algorithm SHA256
```

```sh
sha256sum TalkingSlides-Setup-0.2.0-linux-x64.tar.gz
tar -xzf TalkingSlides-Setup-0.2.0-linux-x64.tar.gz
./TalkingSlides-Setup
```

For a Windows candidate ZIP, compare the ZIP’s digest to the supplied checksum, extract the whole ZIP and keep each `_internal` folder next to its executable. Open `TalkingSlides-Setup.exe`. The candidate requires the exact Git revision shown on its Overview and uses **Repository → Use selected folder** to connect that checkout. Use the source checkout that accompanies the package. Build the next installer against the exact integrated source revision and record its commit alongside the package checksum.

## First run

1. In **Overview**, select **Check prerequisites**. Open **Health Center** for the results. Install missing prerequisites using their official installers after reviewing and accepting their prompts yourself. Recheck after setup.
2. Under **Repository**, choose the intended checkout. In the public assistant you can clone into a new folder. In a pinned candidate, select the supplied local Git checkout.
3. Under **Configuration**, review the settings for this checkout. Create `infra/.env` from the template if needed. Set distinct values for the Django secret key, media signing secret and PostgreSQL password. The default local storage mode is `filesystem`. Keep the configuration and `storage_local/` outside Git. Use enough space for the Core images and dependencies.
4. In **Service Control**, choose **Core** and review the start confirmation. If an image is absent, use the individual build or pull action for that service after reviewing its prompt. The web service also installs its declared frontend packages on first startup. Core includes the database, queue, API and browser application. Rendering requires a configured narration service and render worker. See the full runtime guide for those services and the project’s moderation settings.
5. Refresh service status. Choose **Open Studio** after the selected checkout’s frontend and API are ready. If you use custom ports, configure the frontend API URL and permitted API origins accordingly.
6. To check persistence, create a disposable draft. Stop Core, start it again from the same checkout, open Studio and check the saved draft and configuration. Stopping the Core group keeps the database volumes and local media.

If Open Studio is unavailable, check whether Docker is responding, the checkout is selected, its configuration is saved and both web and API are ready. Use the service details for remapped ports, or export a sanitized Health Center report for support. [Setup Assistant reference](SETUP_ASSISTANT.md) · [Windows development](INSTALL_WINDOWS.md) · [Full runtime](FULL_STACK_LOCAL_RUNTIME.md) · [Troubleshooting](TROUBLESHOOTING.md)
