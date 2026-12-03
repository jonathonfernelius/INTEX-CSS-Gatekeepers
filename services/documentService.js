const {
    PutObjectCommand,
    GetObjectCommand,
    DeleteObjectCommand,
    ListObjectsV2Command
} = require("@aws-sdk/client-s3");

const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");
const { randomUUID } = require("crypto");
const { s3, BUCKETS } = require("../config/s3");
const path = require("node:path");
const yauzl = require("yauzl");
const CFB = require("cfb");

const MAX_FILE_SIZE = 10 * 1024 * 1024;

const TYPES = {
    pdf: "application/pdf",
    doc: "application/msword",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
};

function getBucket(category) {
    if (!Object.hasOwn(BUCKETS, category)) {
        throw new Error("Invalid document category");
    }

    return BUCKETS[category];
}

function documentType(filename) {
    const extension = path.extname(String(filename))
        .slice(1)
        .toLowerCase();

    return Object.hasOwn(TYPES, extension) ? extension : "";
}

// Validate DOCX structure without extracting its contents.
function isWordZip(buffer) {
    return new Promise((resolve) => {
        yauzl.fromBuffer(buffer, {
            lazyEntries: true,
            validateEntrySizes: true
        }, (err, zip) => {
            if (err) return resolve(false);

            const names = new Set();
            let count = 0;

            const finish = (result) => {
                zip.close();
                resolve(result);
            };

            zip.on("error", () => finish(false));

            zip.on("entry", (entry) => {
                if (++count > 10000 ||
                    (entry.generalPurposeBitFlag & 1)) {
                    return finish(false);
                }

                names.add(entry.fileName);
                zip.readEntry();
            });

            zip.on("end", () => resolve(
                names.has("[Content_Types].xml") &&
                names.has("word/document.xml") &&
                !names.has("word/vbaProject.bin")
            ));

            zip.readEntry();
        });
    });
}

// Validate PDF, DOC and DOCX files.
async function validateDocument(file) {
    const extension = documentType(file?.originalname || "");
    const buffer = file?.buffer;

    let valid = false;

    if (
        extension &&
        Buffer.isBuffer(buffer) &&
        buffer.length > 0 &&
        buffer.length <= MAX_FILE_SIZE
    ) {
        if (extension === "pdf") {
            valid = buffer.subarray(0, 5).toString() === "%PDF-";
        }

        if (
            extension === "doc" &&
            buffer.subarray(0, 8).equals(
                Buffer.from("d0cf11e0a1b11ae1", "hex")
            )
        ) {
            try {
                const container = CFB.read(buffer, {
                    type: "buffer"
                });

                const stream = CFB.find(
                    container,
                    "WordDocument"
                );

                valid = Boolean(
                    stream &&
                    stream.type === 2 &&
                    stream.content?.length
                );
            } catch {
                valid = false;
            }
        }

        if (extension === "docx") {
            valid = await isWordZip(buffer);
        }
    }

    if (!valid) {
        const error = new Error(
            "Choose a valid PDF, DOC, or DOCX file (maximum 10 MB)."
        );

        error.status = 400;
        throw error;
    }

    return extension;
}

// Upload a document to S3.
async function uploadDocument(category, file) {
    const bucket = getBucket(category);
    const extension = await validateDocument(file);
    const key = `${randomUUID()}.${extension}`;

    await s3.send(new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: file.buffer,
        ContentType: TYPES[extension],
        ContentDisposition:
            extension === "pdf" ? "inline" : "attachment"
    }));

    return key;
}

// Generate a temporary viewing or downloading URL.
async function getDocumentUrl(
    category,
    key,
    filename = key,
    download = false
) {
    const extension = documentType(key);

    if (!extension) {
        throw new Error("Unsupported stored document type");
    }

    const safeName = String(filename)
        .replace(/[\x00-\x1f\x7f/\\]/g, "_");

    const fallback = safeName
        .replace(/[^a-zA-Z0-9._ -]/g, "_")
        || `document.${extension}`;

    const encoded = encodeURIComponent(safeName)
        .replace(/['()*]/g, (c) =>
            "%" + c.charCodeAt(0).toString(16)
        );

    const disposition =
        download || extension !== "pdf"
            ? "attachment"
            : "inline";

    const command = new GetObjectCommand({
        Bucket: getBucket(category),
        Key: key,
        ResponseContentType: TYPES[extension],
        ResponseContentDisposition:
            `${disposition}; filename="${fallback}"; filename*=UTF-8''${encoded}`,
        ResponseCacheControl: "private, no-store"
    });

    return getSignedUrl(s3, command, {
        expiresIn: 300
    });
}

// Delete a document from S3.
async function deleteDocument(category, key) {
    await s3.send(new DeleteObjectCommand({
        Bucket: getBucket(category),
        Key: key
    }));
}

async function getDocumentAttachment(category, key, filename) {
    const extension = documentType(key);
    if (!extension) throw new Error("Unsupported stored document type");
    const result = await s3.send(new GetObjectCommand({ Bucket: getBucket(category), Key: key }));
    if (!result.ContentLength || result.ContentLength > MAX_FILE_SIZE) {
        result.Body?.destroy();
        throw new Error("Invalid stored document size");
    }
    const base = String(filename || "").replace(/\.[^.]*$/, "")
        .replace(/[^a-zA-Z0-9._ -]/g, "_").slice(0, 150) || "newsletter";
    return {
        ContentType: TYPES[extension],
        ContentDisposition: "ATTACHMENT",
        ContentTransferEncoding: "BASE64",
        FileName: base + "." + extension,
        RawContent: await result.Body.transformToByteArray(),
    };
}

// List stored documents.
async function listDocuments(category) {
    const documents = [];
    let continuationToken;

    do {
        const response = await s3.send(
            new ListObjectsV2Command({
                Bucket: getBucket(category),
                ContinuationToken: continuationToken
            })
        );

        documents.push(...(response.Contents || []));
        continuationToken = response.NextContinuationToken;
    } while (continuationToken);

    return documents;
}

module.exports = {
    uploadDocument,
    getDocumentUrl,
    getDocumentAttachment,
    deleteDocument,
    listDocuments,
    documentType,
    MAX_FILE_SIZE
};
