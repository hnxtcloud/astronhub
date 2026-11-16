package com.iflytek.skillhub.storage;

import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.BucketAlreadyOwnedByYouException;
import software.amazon.awssdk.services.s3.model.CreateBucketConfiguration;
import software.amazon.awssdk.services.s3.model.CreateBucketRequest;

/** Shared write-only bucket preparation after the provider explicitly reports NoSuchBucket. */
public final class S3BucketPreparation {
    private S3BucketPreparation() { }

    public static void createMissingBucket(S3Client client, S3StorageProperties properties) {
        if (!properties.isAutoCreateBucket()) {
            throw new IllegalStateException("Automatic S3 bucket creation is disabled");
        }
        var request = CreateBucketRequest.builder().bucket(properties.getBucket());
        if (!"us-east-1".equals(properties.getRegion())) {
            request.createBucketConfiguration(CreateBucketConfiguration.builder()
                    .locationConstraint(properties.getRegion()).build());
        }
        try {
            client.createBucket(request.build());
        } catch (BucketAlreadyOwnedByYouException concurrentCreation) {
            // Another writer created our bucket after the failed write; retry that write.
            // BucketAlreadyExists is deliberately not accepted: another account may own it.
        }
    }
}
