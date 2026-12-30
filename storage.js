const LOCAL_STORAGE_KEY = 'mindide_data';

class MindStorage {
    constructor() {
        this.dirHandle = null;
        this.mode = 'browser'; // 'folder' | 'browser'
    }

    hasFolderAccess() {
        return Boolean(this.dirHandle);
    }

    isDirectoryPickerSupported() {
        return typeof window.showDirectoryPicker === 'function';
    }

    saveToBrowserCache(filesMap) {
        try {
            const payload = {
                updated_at: new Date().toISOString(),
                files: filesMap
            };
            localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(payload));
            return true;
        } catch (e) {
            console.warn('Не удалось сохранить в localStorage:', e);
            return false;
        }
    }

    loadFromBrowserCache() {
        try {
            const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (parsed && parsed.files && typeof parsed.files === 'object') {
                return parsed.files;
            }
        } catch (e) {
            console.warn('Ошибка чтения localStorage:', e);
        }
        return null;
    }

    async writeFileToDir(handle, filename, content) {
        const fileHandle = await handle.getFileHandle(filename, { create: true });
        const writable = await fileHandle.createWritable();
        await writable.write(content);
        await writable.close();
    }

    async saveSingleFile(filename, content, fullFilesMap) {
        // Всегда дублируем в память браузера как надежный буфер
        this.saveToBrowserCache(fullFilesMap);

        if (this.dirHandle) {
            try {
                await this.writeFileToDir(this.dirHandle, filename, content);
                return { ok: true, status: '✓ Папка: ' + this.dirHandle.name };
            } catch (e) {
                return { ok: false, status: '⚠️ Ошибка записи в папку (сохранено в браузер)' };
            }
        }
        return { ok: true, status: '💾 Сохранено в браузере' };
    }

    async deleteSingleFile(filename, fullFilesMap) {
        this.saveToBrowserCache(fullFilesMap);

        if (this.dirHandle) {
            try {
                await this.dirHandle.removeEntry(filename);
            } catch (e) {
                console.log('Файл не найден при удалении с диска:', filename);
            }
        }
    }

    async openLocalFolder() {
        if (!this.isDirectoryPickerSupported()) {
            throw new Error('UNSUPPORTED_API');
        }
        const handle = await window.showDirectoryPicker();
        this.dirHandle = handle;
        this.mode = 'folder';

        const loadedFiles = {};
        for await (const entry of handle.values()) {
            if (entry.kind === 'file' && entry.name.endsWith('.md')) {
                const file = await entry.getFile();
                loadedFiles[entry.name] = await file.text();
            }
        }

        if (!loadedFiles['_template.md']) {
            loadedFiles['_template.md'] = DEFAULT_TEMPLATE;
            await this.writeFileToDir(handle, '_template.md', DEFAULT_TEMPLATE);
        }

        this.saveToBrowserCache(loadedFiles);
        return {
            files: loadedFiles,
            status: '📂 Папка: ' + handle.name
        };
    }

    // Развертывание текущей базы (из JSON или памяти браузера) в выбранную папку на ПК
    async unpackToFolder(filesMap, cleanExtraMd = false) {
        if (!this.isDirectoryPickerSupported()) {
            throw new Error('UNSUPPORTED_API');
        }
        const targetHandle = await window.showDirectoryPicker({ mode: 'readwrite' });

        if (cleanExtraMd) {
            const existingMd = [];
            for await (const entry of targetHandle.values()) {
                if (entry.kind === 'file' && entry.name.endsWith('.md') && !filesMap[entry.name]) {
                    existingMd.push(entry.name);
                }
            }
            for (const fname of existingMd) {
                await targetHandle.removeEntry(fname);
            }
        }

        let writtenCount = 0;
        for (const [fname, content] of Object.entries(filesMap)) {
            if (!fname.endsWith('.md')) continue;
            await this.writeFileToDir(targetHandle, fname, content);
            writtenCount++;
        }

        // Подключаем эту папку как текущую рабочую директорию
        this.dirHandle = targetHandle;
        this.mode = 'folder';
        this.saveToBrowserCache(filesMap);

        return {
            writtenCount,
            folderName: targetHandle.name,
            status: '📂 Папка: ' + targetHandle.name
        };
    }

    parseWorldviewJsonText(jsonText) {
        const data = JSON.parse(jsonText);
        if (!data || typeof data !== 'object' || !data.files || typeof data.files !== 'object') {
            throw new Error('Неверный формат файла: отсутствует объект "files".');
        }
        const importedFiles = { ...data.files };
        if (!importedFiles['_template.md']) {
            importedFiles['_template.md'] = DEFAULT_TEMPLATE;
        }
        return importedFiles;
    }
}

const mindStorage = new MindStorage();
