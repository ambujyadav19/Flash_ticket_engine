const mongoose = require('mongoose');

const EVENT_CATEGORIES = ['concert', 'sports', 'theater', 'conference', 'comedy', 'festival'];

const eventSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 200,
    },
    category: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      enum: EVENT_CATEGORIES,
    },
    eventDate: {
      type: Date,
      required: true,
    },
    totalSeats: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: Number.isInteger,
        message: 'totalSeats must be an integer',
      },
    },
    availableSeats: {
      type: Number,
      required: true,
      min: 0,
      validate: [
        {
          validator: Number.isInteger,
          message: 'availableSeats must be an integer',
        },
        {
          validator(value) {
            return value <= this.totalSeats;
          },
          message: 'availableSeats cannot exceed totalSeats',
        },
      ],
    },
    price: {
      type: Number,
      required: true,
      min: 0,
    },
  },
  {
    timestamps: true,
    versionKey: 'version',
  }
);

// ESR (Equality -> Sort -> Range) compound index for category filtering + eventDate sorting/range queries
eventSchema.index({ category: 1, eventDate: 1 });

const Event = mongoose.model('Event', eventSchema);

module.exports = {
  Event,
  EVENT_CATEGORIES,
};
