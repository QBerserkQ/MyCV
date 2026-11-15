import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { tests } from "../dataJson/tests";
import "./TestPage.css";

// Перемешивает массив алгоритмом Fisher–Yates.
function shuffleArray(items = []) {
    const result = [...items];

    for (let i = result.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [result[i], result[j]] = [result[j], result[i]];
    }

    return result;
}

// Вопрос на сопоставление (type: "matching", pairs: [{ left, left_image, right }]).
function isMatching(question) {
    return question?.type === "matching" && Array.isArray(question.pairs);
}

// Создаёт перемешанную копию вопроса, сохраняя correct у каждого варианта.
function shuffleQuestion(question) {
    if (isMatching(question)) {
        // id пары = её исходный индекс, по нему хранится выбранный ответ.
        const pairs = question.pairs.map((pair, index) => ({
            ...pair,
            id: index,
        }));

        return {
            ...question,
            options: [],
            pairs: shuffleArray(pairs),
            // Варианты ответов для выпадающих списков (без повторов).
            choices: shuffleArray([...new Set(pairs.map((pair) => pair.right))]),
        };
    }

    return {
        ...question,
        options: shuffleArray(question.options ?? []),
    };
}

// Формирует URL изображения внутри папки выбранного теста.
function getImageUrl(path, testId) {
    if (!path) return "";

    if (/^(https?:)?\/\//.test(path) || path.startsWith("data:")) {
        return path;
    }

    const cleanPath = path.replace(/^\/+/, "");

    if (cleanPath.startsWith("tests/")) {
        return `/${cleanPath}`;
    }

    return `/tests/${testId}/${cleanPath}`;
}

function getCorrectIndexes(question) {
    return (question.options ?? [])
        .map((option, index) => (option.correct ? index : -1))
        .filter((index) => index !== -1);
}

function isMultipleChoice(question) {
    return (
        question.type === "multi_select" ||
        question.type === "multiple_select" ||
        getCorrectIndexes(question).length > 1
    );
}

// Нужна ли кнопка «Verifică răspunsul» (ответ проверяется не сразу).
function requiresCheck(question) {
    return isMatching(question) || isMultipleChoice(question);
}

// Дан ли хотя бы один ответ на вопрос.
// Для сопоставления ответ - объект { [pair.id]: выбранный текст }.
function isAnswered(question, answer) {
    if (isMatching(question)) {
        return Object.values(answer ?? {}).some(Boolean);
    }

    return (answer ?? []).length > 0;
}

function isPairCorrect(pair, answer) {
    return (answer ?? {})[pair.id] === pair.right;
}

// Вопрос засчитывается, только если ответ полностью правильный.
function isAnswerCorrect(question, answer) {
    if (isMatching(question)) {
        return question.pairs.every((pair) => isPairCorrect(pair, answer));
    }

    const selected = answer ?? [];
    const correct = getCorrectIndexes(question);

    return (
        selected.length === correct.length &&
        selected.every((index) => correct.includes(index))
    );
}

function TestPage() {
    const { testId } = useParams();

    const test = tests.find((item) => item.id === testId);

    const [questions, setQuestions] = useState([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState("");

    const [currentIndex, setCurrentIndex] = useState(0);
    const [answers, setAnswers] = useState({});
    const [checkedQuestions, setCheckedQuestions] = useState({});
    const [finished, setFinished] = useState(false);
    const [showAllQuestions, setShowAllQuestions] = useState(false);

    // Загружаем questions.json выбранного теста.
    useEffect(() => {
        const controller = new AbortController();

        async function loadQuestions() {
            setLoading(true);
            setLoadError("");
            setQuestions([]);
            setCurrentIndex(0);
            setAnswers({});
            setCheckedQuestions({});
            setFinished(false);
            setShowAllQuestions(false);

            if (!test) {
                setLoadError("Testul solicitat nu există.");
                setLoading(false);
                return;
            }

            try {
                const response = await fetch(
                    `/tests/${test.id}/questions.json`,
                    { signal: controller.signal }
                );

                if (!response.ok) {
                    throw new Error(
                        `Nu s-a putut încărca testul (${response.status}).`
                    );
                }

                const data = await response.json();

                const sourceQuestions = Array.isArray(data)
                    ? data
                    : data.questions ?? [];

                if (
                    !Array.isArray(sourceQuestions) ||
                    sourceQuestions.length === 0
                ) {
                    throw new Error(
                        "Nu au fost găsite întrebări în questions.json."
                    );
                }

                // Перемешиваем вопросы и варианты ответов.
                const shuffledQuestions = shuffleArray(sourceQuestions).map(
                    shuffleQuestion
                );

                setQuestions(shuffledQuestions);
            } catch (error) {
                if (error.name !== "AbortError") {
                    console.error("Eroare la încărcarea testului:", error);
                    setLoadError(error.message || "A apărut o eroare.");
                }
            } finally {
                if (!controller.signal.aborted) {
                    setLoading(false);
                }
            }
        }

        loadQuestions();

        return () => controller.abort();
    }, [testId]);

    const currentQuestion = questions[currentIndex];

    const answeredCount = questions.filter((question) =>
        isAnswered(question, answers[question.id])
    ).length;

    // Подсчёт баллов: правильны должны быть все выбранные ответы
    // (для сопоставления - все пары).
    const score = useMemo(() => {
        return questions.reduce(
            (total, question) =>
                total + (isAnswerCorrect(question, answers[question.id]) ? 1 : 0),
            0
        );
    }, [answers, questions]);

    // Выбор или отмена выбора варианта ответа.
    function selectOption(optionIndex) {
        if (finished || !currentQuestion) return;

        const question = currentQuestion;
        const previous = answers[question.id] ?? [];
        const multiple = isMultipleChoice(question);

        let next;

        if (multiple) {
            // Для вопросов с несколькими ответами можно выбирать
            // и снимать несколько вариантов.
            if (previous.includes(optionIndex)) {
                next = previous.filter((index) => index !== optionIndex);
            } else {
                next = [...previous, optionIndex];
            }

            // После изменения выбора требуется новая проверка.
            setCheckedQuestions((old) => ({
                ...old,
                [question.id]: false,
            }));
        } else {
            // Для одиночного ответа всегда выбран только один вариант.
            next = [optionIndex];
        }

        setAnswers((old) => ({
            ...old,
            [question.id]: next,
        }));
    }

    // Выбор ответа для одной пары в вопросе на сопоставление.
    function selectMatch(pairId, value) {
        if (finished || !currentQuestion) return;

        const questionId = currentQuestion.id;

        // После проверки ответы заблокированы.
        if (checkedQuestions[questionId]) return;

        setAnswers((old) => {
            const next = { ...(old[questionId] ?? {}) };

            if (value) {
                next[pairId] = value;
            } else {
                delete next[pairId];
            }

            return { ...old, [questionId]: next };
        });
    }

    // Проверка ответа по кнопке.
    function checkAnswer() {
        if (!currentQuestion) return;

        if (!isAnswered(currentQuestion, answers[currentQuestion.id])) return;

        setCheckedQuestions((old) => ({
            ...old,
            [currentQuestion.id]: true,
        }));
    }

    function goTo(index) {
        setCurrentIndex(
            Math.max(0, Math.min(index, questions.length - 1))
        );
        setShowAllQuestions(false);
    }

    function finishTest() {
        setFinished(true);
        setShowAllQuestions(false);
        window.scrollTo({ top: 0, behavior: "smooth" });
    }

    function restartTest() {
        // Новая попытка: перемешиваем вопросы и варианты заново.
        setQuestions((old) => shuffleArray(old).map(shuffleQuestion));
        setAnswers({});
        setCheckedQuestions({});
        setCurrentIndex(0);
        setFinished(false);
        setShowAllQuestions(false);
        window.scrollTo({ top: 0, behavior: "smooth" });
    }

    if (loading) {
        return (
            <main className="test-page">
                <p>Se încarcă testul...</p>
            </main>
        );
    }

    if (loadError || !test || questions.length === 0) {
        return (
            <main className="test-page">
                <h1>{test?.title ?? "Test"}</h1>
                <p>{loadError || "Nu au fost găsite întrebări."}</p>
                <Link className="test-back-link" to="/test">
                    ← Înapoi la teste
                </Link>
            </main>
        );
    }

    const matching = isMatching(currentQuestion);
    const currentAnswer = answers[currentQuestion?.id];

    const selectedOptions = matching ? [] : currentAnswer ?? [];
    const selectedMatches = matching ? currentAnswer ?? {} : {};

    // Правильные ответы показываем только после проверки.
    const feedbackShown = requiresCheck(currentQuestion)
        ? Boolean(checkedQuestions[currentQuestion?.id])
        : selectedOptions.length > 0;

    return (
        <main className="test-page">
            <header className="test-header">
                <Link className="test-back-link" to="/test">
                    ← Înapoi la teste
                </Link>

                <div className="test-heading">
                    <div>
                        <p className="test-eyebrow">TEST INTERACTIV</p>
                        <h1>{test.title}</h1>
                        <p className="test-subtitle">
                            {test.description || "Verifică-ți cunoștințele."}
                        </p>
                    </div>

                    <div className="test-counter">
                        <strong>
                            {finished ? score : currentIndex + 1}
                        </strong>
                        <span>
                            {finished
                                ? `din ${questions.length} puncte`
                                : `din ${questions.length} întrebări`}
                        </span>
                    </div>
                </div>

                <div
                    className="test-progress"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={questions.length}
                    aria-valuenow={
                        finished ? questions.length : answeredCount
                    }
                >
                    <div
                        className="test-progress-fill"
                        style={{
                            width: `${
                                (answeredCount / questions.length) * 100
                            }%`,
                        }}
                    />
                </div>

                <div className="test-progress-label">
                    <span>Răspunsuri selectate</span>
                    <span>
                        {answeredCount} / {questions.length}
                    </span>
                </div>
            </header>

            {finished ? (
                <section className="test-card test-results">
                    <div className="result-icon" aria-hidden="true">
                        ✓
                    </div>

                    <p className="test-eyebrow">TEST FINALIZAT</p>

                    <h2>
                        Ai obținut {score} din {questions.length} puncte
                    </h2>

                    <p className="result-percentage">
                        {Math.round((score / questions.length) * 100)}%
                    </p>

                    <p className="result-description">
                        Un răspuns este considerat corect numai dacă toate
                        variantele corecte au fost selectate și nicio variantă
                        greșită nu a fost selectată. La întrebările de
                        asociere, toate perechile trebuie să fie corecte.
                    </p>

                    <div className="result-actions">
                        <button
                            className="test-button secondary-button"
                            onClick={() => {
                                setFinished(false);
                                setShowAllQuestions(true);
                            }}
                        >
                            Revizuiește răspunsurile
                        </button>

                        <button
                            className="test-button primary-button"
                            onClick={restartTest}
                        >
                            Reîncepe testul
                        </button>
                    </div>
                </section>
            ) : showAllQuestions ? (
                <section className="test-card">
                    <div className="question-topline">
                        <h2>Toate întrebările</h2>

                        <button
                            className="text-button"
                            onClick={() => setShowAllQuestions(false)}
                        >
                            Înapoi la test
                        </button>
                    </div>

                    <div className="question-grid">
                        {questions.map((question, index) => (
                            <button
                                key={question.id}
                                type="button"
                                className={`question-grid-item ${
                                    isAnswered(question, answers[question.id])
                                        ? "is-answered"
                                        : ""
                                }`}
                                onClick={() => goTo(index)}
                                title={`Întrebarea ${question.id}`}
                            >
                                {question.id}
                            </button>
                        ))}
                    </div>

                    <p className="grid-hint">
                        Verde — ai selectat un răspuns. Alege orice număr
                        pentru a reveni la întrebare.
                    </p>
                </section>
            ) : (
                <section className="test-card">
                    <div className="question-topline">
                        <span className="question-number">
                            ÎNTREBAREA {currentQuestion.id}
                        </span>

                        <button
                            className="text-button"
                            onClick={() => setShowAllQuestions(true)}
                        >
                            Toate întrebările
                        </button>
                    </div>

                    <h2 className="question-title">
                        {currentQuestion.question}
                    </h2>

                    {currentQuestion.question_images?.length > 0 && (
                        <div className="question-images">
                            {currentQuestion.question_images.map(
                                (image, i) => (
                                    <img
                                        key={`${image}-${i}`}
                                        src={getImageUrl(image, test.id)}
                                        alt={`Ilustrație pentru întrebarea ${currentQuestion.id}`}
                                        className="prompt-image"
                                        loading="lazy"
                                    />
                                )
                            )}
                        </div>
                    )}

                    <p className="answer-instruction">
                        {matching
                            ? "Alege răspunsul corect pentru fiecare element."
                            : isMultipleChoice(currentQuestion)
                                ? "Selectează toate variantele corecte."
                                : "Selectează o singură variantă."}
                    </p>

                    {matching ? (
                        <div className="matching">
                            {currentQuestion.columns && (
                                <p className="matching-columns">
                                    {currentQuestion.columns.left} ⇒{" "}
                                    {currentQuestion.columns.right}
                                </p>
                            )}

                            <ul className="matching-list">
                                {currentQuestion.pairs.map((pair, index) => {
                                    const chosen =
                                        selectedMatches[pair.id] ?? "";
                                    const correct =
                                        feedbackShown &&
                                        isPairCorrect(pair, selectedMatches);
                                    const wrong = feedbackShown && !correct;

                                    const itemClass = [
                                        "matching-item",
                                        correct ? "is-correct" : "",
                                        wrong ? "is-incorrect" : "",
                                    ]
                                        .filter(Boolean)
                                        .join(" ");

                                    return (
                                        <li
                                            key={`${currentQuestion.id}-${pair.id}`}
                                            className={itemClass}
                                        >
                                            <div className="matching-left">
                                                {pair.left_image && (
                                                    <img
                                                        src={getImageUrl(
                                                            pair.left_image,
                                                            test.id
                                                        )}
                                                        alt={`Imagine pentru elementul ${index + 1}`}
                                                        className="matching-image"
                                                        loading="lazy"
                                                    />
                                                )}

                                                {pair.left && (
                                                    <span className="matching-left-text">
                                                        {pair.left}
                                                    </span>
                                                )}
                                            </div>

                                            <select
                                                className="matching-select"
                                                value={chosen}
                                                onChange={(event) =>
                                                    selectMatch(
                                                        pair.id,
                                                        event.target.value
                                                    )
                                                }
                                                disabled={feedbackShown}
                                                aria-label={`Răspuns pentru elementul ${index + 1}`}
                                            >
                                                <option value="">
                                                    Alege răspunsul…
                                                </option>

                                                {currentQuestion.choices.map(
                                                    (choice) => (
                                                        <option
                                                            key={choice}
                                                            value={choice}
                                                        >
                                                            {choice}
                                                        </option>
                                                    )
                                                )}
                                            </select>

                                            {wrong && (
                                                <p className="matching-correct-answer">
                                                    Răspuns corect:{" "}
                                                    <strong>{pair.right}</strong>
                                                </p>
                                            )}
                                        </li>
                                    );
                                })}
                            </ul>
                        </div>
                    ) : (
                        <div className="answer-list">
                            {currentQuestion.options.map((option, index) => {
                                const selected = selectedOptions.includes(index);

                                const multiple = isMultipleChoice(currentQuestion);

                                const optionClass = [
                                    "answer-option",
                                    selected ? "selected" : "",
                                    feedbackShown && option.correct
                                        ? "is-correct"
                                        : "",
                                    feedbackShown && selected && !option.correct
                                        ? "is-incorrect"
                                        : "",
                                ]
                                    .filter(Boolean)
                                    .join(" ");

                                return (
                                    <button
                                        key={`${currentQuestion.id}-${index}`}
                                        type="button"
                                        className={optionClass}
                                        onClick={() => selectOption(index)}
                                        aria-pressed={selected}
                                        disabled={multiple && feedbackShown}
                                    >
                                        <span className="option-marker">
                                            {selected
                                                ? "✓"
                                                : String.fromCharCode(65 + index)}
                                        </span>

                                        <span className="option-content">
                                            {option.image && (
                                                <img
                                                    src={getImageUrl(
                                                        option.image,
                                                        test.id
                                                    )}
                                                    alt={`Imagine pentru varianta ${index + 1}`}
                                                    className="option-image"
                                                    loading="lazy"
                                                />
                                            )}

                                            {option.text && (
                                                <span className="option-text">
                                                    {option.text}
                                                </span>
                                            )}
                                        </span>
                                    </button>
                                );
                            })}
                        </div>
                    )}

                    {requiresCheck(currentQuestion) && (
                        <div className="answer-check">
                            <button
                                type="button"
                                className="test-button primary-button"
                                onClick={checkAnswer}
                                disabled={
                                    !isAnswered(currentQuestion, currentAnswer) ||
                                    feedbackShown
                                }
                            >
                                Verifică răspunsul
                            </button>
                        </div>
                    )}

                    {feedbackShown && (
                        <p className="answer-feedback" aria-live="polite">
                            {isAnswerCorrect(currentQuestion, currentAnswer)
                                ? matching
                                    ? "Corect! Toate perechile sunt corecte."
                                    : "Corect! Ai selectat toate variantele corecte."
                                : matching
                                    ? "Răspuns incorect. Pentru perechile greșite este afișat răspunsul corect."
                                    : "Răspuns incorect. Variantele corecte sunt evidențiate cu verde."}
                        </p>
                    )}

                    <footer className="question-navigation">
                        <button
                            className="test-button secondary-button"
                            onClick={() => goTo(currentIndex - 1)}
                            disabled={currentIndex === 0}
                        >
                            ← Înapoi
                        </button>

                        <span className="navigation-count">
                            {currentIndex + 1} / {questions.length}
                        </span>

                        {currentIndex < questions.length - 1 ? (
                            <button
                                className="test-button primary-button"
                                onClick={() => goTo(currentIndex + 1)}
                            >
                                Următoarea →
                            </button>
                        ) : (
                            <button
                                className="test-button primary-button"
                                onClick={finishTest}
                            >
                                Finalizează testul
                            </button>
                        )}
                    </footer>

                    {currentIndex === questions.length - 1 && (
                        <p className="finish-hint">
                            Poți reveni la întrebările anterioare înainte
                            de a finaliza testul.
                        </p>
                    )}
                </section>
            )}
        </main>
    );
}

export default TestPage;