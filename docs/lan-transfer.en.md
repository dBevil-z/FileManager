# LAN links and QR transfers

[English](lan-transfer.en.md) · [简体中文](lan-transfer.md)

## Share files or receive uploads

1. Right-click files or folders and choose **Create LAN sharing link…**. Review the bundled plugin on first use. You can re-enable it in Plugins.
2. Select the Wi-Fi or wired interface that the other device can reach. Choose 5, 15 or 30 minutes, or 1, 4 or 24 hours. The default is 30 minutes. Links created from the context menu allow downloads only unless you enable uploads and choose a destination.
3. Optionally set a temporary password of 6–64 characters. Create the link, then copy it or let the other person scan the QR code. With a password, the displayed host and port also open the sign-in page. Send the password separately. Without one, the full link or QR code is required.
4. Minimize the panel to keep sharing. Reopen it from the status bar to add or remove files. A new link invalidates the old one. Closing the panel or main window, disabling, updating or removing the plugin, or reaching the expiry ends the session.

Launching the tool from Plugins starts with uploads enabled and an empty file list. Received files stay out of the share. Identical names get a number. Completed uploads can be undone.

**Use a trusted LAN only.** The server listens on the chosen private IPv4 address and a temporary port during sharing. HTTP carries passwords and files without encryption. Use a unique temporary password and keep the port off the public internet. If the other device cannot connect, check the network interface, client isolation and firewall.

## In the browser

Download individual files or select several to get a ZIP. When uploads are enabled, choose files or drag them onto the upload area. On a phone, **发送到电脑** jumps to uploads. The browser page currently uses Simplified Chinese.

![LAN transfer page in a mobile browser](screenshots/lan-mobile.png)

## What others can access

The browser refreshes shared names, types and sizes every two seconds. It cannot browse your local disks. Folder archives include the regular files and directories registered when shared, including empty directories. They skip hidden items, symbolic links and nested mounts. Avoid sharing an entire home directory. Re-add files that change. Removing a file cannot revoke bytes already sent.

Each session allows up to 256 top-level items and 10,000 entries inside shared folders in total. Each file and ZIP is limited to 20 GiB. Allow space for ZIP headers and temporary files. Archive incompatible or non-UTF-8 filenames separately first.

The host manages the transfer service and the plugin gets no script-level network access. Each session allows two concurrent transfers and up to five password attempts per minute. A failed download leaves the current browser page open so an upload can continue.
