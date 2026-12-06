import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { formatDuration, longestOutputDuration } from "./helpers.mjs";

const documentClient = DynamoDBDocumentClient.from(new DynamoDBClient({ maxAttempts: 3 }), {
  marshallOptions: { removeUndefinedValues: true }
});

function safeError(detail) {
  const raw = detail?.errorMessage || detail?.messages?.[0]?.info || `MediaConvert job ${detail?.status || "failed"}`;
  return String(raw).replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 500);
}

export const handler = async (event) => {
  const detail = event?.detail || {};
  const metadata = detail.userMetadata || detail.UserMetadata || {};
  const videoId = metadata.videoId;
  const jobId = detail.jobId || detail.id;
  const status = detail.status;

  if (metadata.publisher !== "blue-current-auto" || !videoId || !jobId) {
    console.log(JSON.stringify({ action: "ignored", status, jobId, metadata }));
    return { ignored: true };
  }

  const common = {
    TableName: process.env.VIDEOS_TABLE,
    Key: { videoId },
    ConditionExpression: "mediaConvertJobId = :jobId AND #status = :processing",
    ExpressionAttributeNames: { "#status": "status" }
  };

  try {
    if (status === "COMPLETE") {
      const record = await documentClient.send(new GetCommand({
        TableName: process.env.VIDEOS_TABLE,
        Key: { videoId },
        ProjectionExpression: "sourceStem, sourceKey",
        ConsistentRead: true
      }));
      const sourceStem = record.Item?.sourceStem;
      if (!record.Item) return { stale: true, videoId };
      if (!sourceStem) throw new Error(`Catalogue record ${videoId} has no sourceStem`);
      const encodedStem = encodeURIComponent(sourceStem);
      const baseUrl = `https://${process.env.CLOUDFRONT_DOMAIN}`;
      const pendingReview = record.Item.sourceKey?.startsWith("incoming/contributors/");
      await documentClient.send(new UpdateCommand({
        ...common,
        ExpressionAttributeNames: { ...common.ExpressionAttributeNames, "#duration": "duration" },
        UpdateExpression: `SET #status = :status, #duration = :duration, streamUrl = :streamUrl, image = :image, ${pendingReview ? "processedAt" : "publishedAt"} = :completedAt, updatedAt = :updatedAt REMOVE errorMessage`,
        ExpressionAttributeValues: {
          ":jobId": jobId,
          ":processing": "PROCESSING",
          ":status": pendingReview ? "PENDING_REVIEW" : "PUBLISHED",
          ":duration": formatDuration(longestOutputDuration(detail)),
          ":streamUrl": `${baseUrl}/hls/${videoId}/${encodedStem}.m3u8`,
          ":image": `${baseUrl}/thumbnails/${videoId}/${encodedStem}_thumb.0000000.jpg`,
          ":completedAt": new Date().toISOString(),
          ":updatedAt": new Date().toISOString()
        }
      }));
      console.log(JSON.stringify({ action: pendingReview ? "pending_review" : "published", videoId, jobId }));
      return { videoId, published: !pendingReview };
    }

    await documentClient.send(new UpdateCommand({
      ...common,
      UpdateExpression: "SET #status = :status, errorMessage = :message, updatedAt = :updatedAt",
      ExpressionAttributeValues: {
        ":jobId": jobId,
        ":processing": "PROCESSING",
        ":status": "FAILED",
        ":message": safeError(detail),
        ":updatedAt": new Date().toISOString()
      }
    }));
    console.log(JSON.stringify({ action: "failed", videoId, jobId, status }));
    return { videoId, published: false };
  } catch (error) {
    if (error?.name === "ConditionalCheckFailedException") {
      console.log(JSON.stringify({ action: "stale_event_ignored", videoId, jobId }));
      return { stale: true, videoId };
    }
    throw error;
  }
};
