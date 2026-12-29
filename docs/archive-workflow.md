# 压缩与解压

右键文件或文件夹可将多选内容压缩为 ZIP、7z、TAR 或 TAR.GZ；右键这些压缩包可解压到当前目录或指定目录下的独立文件夹。操作使用后台任务和撤销日志。内置处理格式。

输出先在目标位置的私有临时目录完成，再发布；重名自动编号，禁止输出进入被压缩目录。解压校验路径和链接，拒绝越界、特殊设备及重复文件，失败或取消清理临时内容。安全的相对符号链接保留，文件权限只恢复普通权限位。原文件保留，完成结果支持撤销。

选择文件或文件夹后右键“压缩…”，设置格式、名称和保存位置。单选支持的压缩包后右键“解压…”，设置独立解压文件夹名称和位置。任务进度及取消入口在底部状态栏和任务中心，完成后可撤销。

双击压缩包可分页查看内容。筛选只作用于当前页，跨页最多勾选 1,000 项。选中目录会包含其全部子项，如需排除个别文件，请先取消勾选上级目录，再选具体文件。筛选时必须勾选项目才能解压。要解压整个包，请清空筛选和选择，再点击“解压全部”。源包改变后需重新查看并选择。

ZIP/7z 可设置密码，7z 密码同时保护文件列表，ZIP 的文件名仍可能可见。同名解压目录可自动编号或停止操作并保留原目录。

普通 ZIP、TAR 支持经过校验的相对符号链接，TAR 还支持硬链接。加密 ZIP 和 7z 打包处理普通文件和目录。单次内容上限 100 GiB、200000 项，TAR 扩展头上限 256 KiB。非 UTF-8 源文件名可使用 TAR。源文件在扫描后发生变化时终止压缩并清理临时输出。RAR、其他未启用的编解码器和解压合并仍待实现。

## English

Use the context menu to compress ZIP, 7z, TAR or TAR.GZ and extract ZIP, 7z, TAR or TAR.GZ/TGZ. Choose an output name and directory, follow background progress in Task Center, cancel work or undo published results.

Double-click an archive to browse its paged contents. Select files or directories across pages to extract them, or clear the selection to extract the entire archive. Directory selection includes its children. Changes to the source archive require a fresh inspection.

ZIP and 7z support passwords. The 7z password also protects its file list, while ZIP filenames can remain visible. Existing extraction folders can be preserved by automatic numbering or by stopping the operation.

Ordinary ZIP and TAR preserve validated relative symbolic links, and TAR also supports hard links. Encrypted ZIP and 7z creation accepts regular files and directories. Operations are limited to 100 GiB and 200,000 entries, with TAR extension headers capped at 256 KiB. Use TAR for non-UTF-8 source names. Source changes abort compression and clean staging. RAR, additional codecs and extraction merging remain planned.
