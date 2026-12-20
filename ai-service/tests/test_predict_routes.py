from app.main import create_app


def test_predict_engagement_validation_error():
    app = create_app()
    client = app.test_client()

    res = client.post("/predict/engagement", json={"channel": "instagram", "body": "   "})
    assert res.status_code == 400
    assert "error" in res.get_json()


def test_predict_engagement_route_success():
    app = create_app()
    client = app.test_client()

    payload = {
        "channel": "linkedin",
        "draft": {
            "body": "How our 5-person accounting team cut month-end close by 40%. "
                    "Read the full checklist and comment what tools you use! "
                    "#accounting #smallbusiness #operations",
            "mediaUrls": ["https://cdn.test/slide1.png", "https://cdn.test/slide2.png"],
        },
        "scheduledAt": "2026-11-18T10:00:00Z",
        "timezone": "UTC",
        "history": [],
    }
    res = client.post("/predict/engagement", json=payload)
    assert res.status_code == 200
    data = res.get_json()
    assert data["channel"] == "linkedin"
    assert data["modelVersion"] == "f06-prior-v1"
    assert data["featureSnapshot"]["format"] == "carousel"
    assert len(data["recommendedTimeSlots"]) == 3
    assert data["recommendedFormat"] is not None


def test_predict_evaluate_route_validation_and_success():
    app = create_app()
    client = app.test_client()

    bad = client.post("/predict/evaluate", json={"history": "not-a-list"})
    assert bad.status_code == 400

    res = client.post("/predict/evaluate", json={"history": []})
    assert res.status_code == 200
    body = res.get_json()
    assert body["predictionEvaluation"]["sufficientData"] is False
    assert body["timingEvaluation"]["sufficientData"] is False
