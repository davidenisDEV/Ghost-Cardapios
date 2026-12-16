import { DataFile } from './ExtractorData.helper.js';
import { Extractor } from './Extractor.js';
export class ExtractorData extends Extractor {
    // eslint-disable-next-line @typescript-eslint/explicit-module-boundary-types,@typescript-eslint/no-explicit-any
    constructor(unrar, data, password) {
        super(unrar, password);
        this.dataFiles = Object.create(null);
        this.dataFileMap = Object.create(null);
        this.currentFd = 1;
        const rarFile = {
            file: new DataFile(new Uint8Array(data)),
            fd: this.currentFd++,
        };
        this._filePath = '_defaultUnrarJS_.rar';
        this.dataFiles[this._filePath] = rarFile;
        this.dataFileMap[rarFile.fd] = this._filePath;
    }
    extract(options = {}) {
        const { arcHeader, files } = super.extract(options);
        function* getFiles() {
            for (const file of files) {
                if (!file.fileHeader.flags.directory) {
                    const key = this.getExtractedFileName(file.fileHeader.name);
                    file.extraction = this.dataFiles[key].file.readAll();
                    delete this.dataFiles[key];
                    for (const fd of Object.keys(this.dataFileMap)) if (this.dataFileMap[fd] === key) delete this.dataFileMap[fd];
                }
                yield file;
            }
        }
        return { arcHeader, files: getFiles.call(this) };
    }
    getExtractedFileName(filename) {
        return `*Extracted*/${filename}`;
    }
    open(filename) {
        const dataFile = this.dataFiles[filename];
        if (!dataFile) {
            return 0;
        }
        return dataFile.fd;
    }
    create(filename) {
        const fd = this.currentFd++;
        this.dataFiles[this.getExtractedFileName(filename)] = {
            file: new DataFile(),
            fd: this.currentFd++,
        };
        this.dataFileMap[fd] = this.getExtractedFileName(filename);
        return fd;
    }
    closeFile(fd) {
        const fileData = this.dataFiles[this.dataFileMap[fd]];
        if (!fileData) {
            return;
        }
        fileData.file.seek(0, 'SET');
    }
    read(fd, buf, size) {
        const fileData = this.dataFiles[this.dataFileMap[fd]];
        if (!fileData) {
            return -1;
        }
        const data = fileData.file.read(size);
        if (data === null) {
            return -1;
        }
        this.unrar.HEAPU8.set(data, buf);
        return data.byteLength;
    }
    write(fd, buf, size) {
        const fileData = this.dataFiles[this.dataFileMap[fd]];
        if (!fileData) {
            return false;
        }
        if (fileData.file.size + size > 64 * 1024 * 1024) throw new Error("Arquivo individual excede 64 MB.");
        fileData.file.write(this.unrar.HEAPU8.slice(buf, buf + size));
        return true;
    }
    tell(fd) {
        const fileData = this.dataFiles[this.dataFileMap[fd]];
        if (!fileData) {
            return -1;
        }
        return fileData.file.tell();
    }
    seek(fd, pos, method) {
        const fileData = this.dataFiles[this.dataFileMap[fd]];
        if (!fileData) {
            return false;
        }
        return fileData.file.seek(pos, method);
    }
}
