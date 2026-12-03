/**
 * Application module for s3; its exports are called by the server or related workflow.
 */

const { S3Client } = require("@aws-sdk/client-s3");

const s3 = new S3Client({
    region: process.env.AWS_REGION || "us-east-2"
});

const BUCKETS = {
    newsletters: "src-newsletters",
    governance: "src-governance"
};

module.exports = { s3, BUCKETS };