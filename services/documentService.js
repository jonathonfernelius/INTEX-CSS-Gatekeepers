const {
    PutObjectCommand,
    GetObjectCommand,
    DeleteObjectCommand,
    ListObjectsV2Command
} = require("@aws-sdk/client-s3");

const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");
const { randomUUID } = require("crypto");
const { s3, BUCKETS } = require("../config/s3");

// Validate the document category
function getBucket(category) {
    if (!Object.hasOwn(BUCKETS, category)) {
        throw new Error("Invalid document category");
    }

    return BUCKETS[category];
}

// Upload a PDF
async function uploadDocument(category, file) {
    const bucket = getBucket(category);

    if (
        !file ||
        file.mimetype !== "application/pdf" ||
        !Buffer.isBuffer(file.buffer) ||
        file.buffer.subarray(0, 5).toString() !== "%PDF-"
    ) {
        throw new Error("Only PDF files are allowed");
    }

    const key = `${randomUUID()}.pdf`;

    await s3.send(new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: file.buffer,
        ContentType: "application/pdf"
    }));

    return key;
}

// Generate a temporary URL to access a PDF
async function getDocumentUrl(category, key) {
    const command = new GetObjectCommand({
        Bucket: getBucket(category),
        Key: key
    });

    return await getSignedUrl(s3, command, {
        expiresIn: 3600
    });
}

// Delete a PDF
async function deleteDocument(category, key) {
    await s3.send(new DeleteObjectCommand({
        Bucket: getBucket(category),
        Key: key
    }));
}

// List documents in a bucket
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
    deleteDocument,
    listDocuments
};
